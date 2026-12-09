import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, DEMO } from '../src/app.js';
import { createHealth } from '../src/health.js';
import { LIVE_REFUSAL, modeFrom } from '../src/config.js';
import { installNetguard, netguardSelfTest } from '../src/netguard.js';
import { createWorkspaces, createRealLabs, workspaceFrom } from '../src/workspaces.js';
import { applySharedSettings, readSharedSettings } from '../src/settings.js';
import { assertBindAllowed, portProblem, resolvePort } from '../src/safety.js';
import { allPassed, runChecks } from '../src/doctor.js';
import { diagramByName } from '../src/diagramData.js';
import { TALK_TRACK } from '../src/talkTrack.js';

const health = (runChecks = async () => []) => createHealth({ runChecks, now: () => new Date('2026-10-22T12:00:00Z'), intervalMs: 3_600_000 });
const make = (h = health(), opts = {}) => createApp({ health: h, webDist: '/nonexistent', ...(opts.env ? { env: opts.env } : {}) });
afterEach(() => { /* health timers are unref'd */ });

describe('health and info', () => {
  it('answers demo-health/1 and says what this build is', async () => {
    const h = health();
    await h.ready;
    const res = await request(make(h)).get('/api/health');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ schema: 'demo-health/1', at: '2026-10-22T12:00:00.000Z', state: 'ready', runtime: 'offline', demo: DEMO });
    expect(DEMO).toMatchObject({ id: 'mcp-elicitation-lab', version: JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version });
    expect((await request(make(h)).post('/api/health').send({})).status).toBe(405);
    h.stop();
  });
  it('reports broken when a doctor check fails, and unknown when the checks throw', async () => {
    const broken = health(async () => [{ id: 'x', level: 'fail', detail: 'd' }]); await broken.ready;
    expect((await request(make(broken)).get('/api/health')).body.state).toBe('broken');
    const unknown = health(async () => { throw new Error('boom'); }); await unknown.ready;
    expect((await request(make(unknown)).get('/api/health')).body.state).toBe('unknown');
  });
  it('info: rule 19 shape with the real wire available and the gateway check owner-gated', async () => {
    const i = (await request(make()).get('/api/info')).body;
    expect(i.realAvailable).toBe(true);
    expect(i.modes).toEqual(['mock', 'real']);
    expect(i.live).toEqual({ available: false, reason: LIVE_REFUSAL });
    expect(i.simulated).toBe(true);
    expect(i.gatewayCheck).toEqual({ available: false, reason: expect.stringMatching(/owner-gated/) });
    expect(LIVE_REFUSAL).toMatch(/not available/);
  });
  it('mode: POST /api/mode takes exactly {source}, switches the workspace mode, and bad bodies are 400', async () => {
    const app = make();
    const mock = (await request(app).post('/api/mode').send({ source: 'mock' }));
    expect(mock.status).toBe(200);
    expect(mock.body).toEqual({ source: 'mock', realAvailable: true });
    const real = await request(app).post('/api/mode').send({ source: 'real' });
    expect(real.status).toBe(200);
    expect(real.body).toEqual({ source: 'real', realAvailable: true });
    for (const body of [{ source: 'live' }, { source: 1 }, { source: null }, {}, { source: 'mock', extra: 1 }, { mode: 'mock' }, []]) {
      expect((await request(app).post('/api/mode').send(body)).status).toBe(400, JSON.stringify(body));
    }
    expect((await request(app).post('/api/mode')).status).toBe(400);
    expect((await request(app).get('/api/mode')).status).toBe(404, 'there is one toggle endpoint, POST /api/mode');
  });
  it('Reset permits a fresh mode change after a stamped choice', async () => {
    const app = make();
    await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-reset', 'X-Workspace-Change': '1' }).send({ source: 'real' });
    const cleared = await request(app).post('/api/reset').set({ 'X-Workspace': 'mode-reset', 'If-Workspace-Generation': '0' }).send({});
    expect(cleared.status).toBe(200);
    expect(cleared.body.generation).toBe(1);
    expect(cleared.headers['x-workspace-generation']).toBe(cleared.body.generation.toString(), 'Reset reports the committed generation, not the generation it superseded');
    expect(cleared.headers['x-workspace-change']).toBe('0', 'Reset clears the persisted mode sequence');
    const fresh = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-reset', 'X-Workspace-Change': '1' }).send({ source: 'mock' });
    expect(fresh.status).toBe(200);
    expect(fresh.headers['x-workspace-generation']).toBe('1');
    expect((await request(app).get('/api/info').set('X-Workspace', 'mode-reset')).body.mode).toBe('mock');
    const beforeReset = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-reset', 'X-Workspace-Change': '2' }).send({ source: 'real' });
    expect(beforeReset.headers['x-workspace-change']).toBe('2');
    const staleOldGeneration = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-reset', 'X-Workspace-Generation': '0', 'X-Workspace-Change': '3' }).send({ source: 'real' });
    expect(staleOldGeneration.status).toBe(409);
    const lateReceipt = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-reset', 'X-Workspace-Change': '3' }).send({ source: 'mock' });
    expect(lateReceipt.status).toBe(200);
    expect(lateReceipt.headers['x-workspace-change']).toBe('3');
    const beforeResetUnstamped = await request(app).post('/api/mode').set('X-Workspace', 'mode-reset').send({ source: 'real' });
    expect(beforeResetUnstamped.status).toBe(200);
    const unstampableOldGeneration = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-reset', 'X-Workspace-Generation': '0' }).send({ source: 'mock' });
    expect(unstampableOldGeneration.status).toBe(409);
    const nextChange = Number(beforeResetUnstamped.headers['x-workspace-change']) + 1;
    const legacyAfterResetChoice = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-reset', 'X-Workspace-Change': String(nextChange) }).send({ source: 'mock' });
    expect(legacyAfterResetChoice.status).toBe(200);
    expect(legacyAfterResetChoice.headers['x-workspace-change']).toBe(String(nextChange));
  });
  it('an old tab can Reset after eviction or a process restart without reviving an old prompt', async () => {
    let time = new Date('2026-12-08T12:00:00Z');
    const tokens = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32)];
    const spaces = createWorkspaces({ now: () => time, incarnation: () => tokens.shift() });
    const app = createApp({ workspaces: spaces, webDist: '/nonexistent', env: {} });
    const original = await request(app).get('/api/info').set('X-Workspace', 'w-evicted');
    await request(app).post('/api/reset').set({ 'X-Workspace': 'w-evicted', 'If-Workspace-Generation': '0' }).send({});
    time = new Date('2026-12-08T15:00:00Z');
    const replacement = await request(app).get('/api/info').set('X-Workspace', 'w-evicted');
    expect(replacement.headers['x-workspace-generation']).toBe('1', 'a recent eviction tombstone retains the fence');
    expect(replacement.headers['x-workspace-incarnation']).toBe('b'.repeat(32));
    const oldPrompt = await request(app).post('/api/runs').set({ 'X-Workspace': 'w-evicted', 'X-Workspace-Generation': '0' }).send({ scenarioId: 'form-accept' });
    expect(oldPrompt.status).toBe(409);
    const recoveredEviction = await request(app).post('/api/reset').set({
      'X-Workspace': 'w-evicted', 'If-Workspace-Generation': '1', 'X-Workspace-Previous-Incarnation': 'a'.repeat(32), 'X-Workspace-Observed-Incarnation': 'b'.repeat(32),
    }).send({});
    expect(recoveredEviction.body).toMatchObject({ reset: true, generation: 2 });
    expect(recoveredEviction.body.recreated).toBeUndefined();

    // A process restart has no process-local tombstone. Explicit Start over supplies the token for
    // the old incarnation; the successful Reset, not an ordinary /api/info read, authorizes adoption.
    const restart = createApp({ webDist: '/nonexistent', env: {} });
    const restarted = await request(restart).get('/api/info').set('X-Workspace', 'w-evicted');
    expect(restarted.headers['x-workspace-generation']).toBe('0');
    const recovered = await request(restart).post('/api/reset').set({
      'X-Workspace': 'w-evicted', 'If-Workspace-Generation': '2', 'X-Workspace-Previous-Incarnation': 'b'.repeat(32), 'X-Workspace-Observed-Incarnation': restarted.headers['x-workspace-incarnation'],
    }).send({});
    expect(recovered.body).toMatchObject({ reset: true, generation: 1, recreated: true });
    const repeated = await request(restart).post('/api/reset').set({
      'X-Workspace': 'w-evicted', 'If-Workspace-Generation': '2', 'X-Workspace-Previous-Incarnation': 'b'.repeat(32), 'X-Workspace-Observed-Incarnation': restarted.headers['x-workspace-incarnation'],
    }).send({});
    expect(repeated.status).toBe(409);
    const next = await request(restart).post('/api/mode').set({
      'X-Workspace': 'w-evicted', 'X-Workspace-Generation': '1', 'X-Workspace-Change': '1',
    }).send({ source: 'real' });
    expect(next.status).toBe(200);
    expect((await request(restart).post('/api/runs').set({ 'X-Workspace': 'w-evicted', 'X-Workspace-Generation': '2' }).send({ scenarioId: 'form-accept-real' })).status).toBe(409);
  });

  it('an expired tombstone still requires a well-formed explicit recovery handshake', async () => {
    let time = new Date('2026-12-08T12:00:00Z');
    const tokens = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32)];
    const app = createApp({ workspaces: createWorkspaces({ now: () => time, idleMs: 1000, incarnation: () => tokens.shift() }), webDist: '/nonexistent', env: {} });
    const original = await request(app).get('/api/info').set('X-Workspace', 'w-expired');
    await request(app).post('/api/reset').set({ 'X-Workspace': 'w-expired', 'If-Workspace-Generation': '0' }).send({});
    time = new Date('2026-12-08T12:01:00Z');
    const replacement = await request(app).get('/api/info').set('X-Workspace', 'w-expired');
    expect(replacement.headers['x-workspace-generation']).toBe('1');
    expect(replacement.headers['x-workspace-incarnation']).toBe('b'.repeat(32));
    for (const [previous, observed, expected] of [
      ['not-an-incarnation', replacement.headers['x-workspace-incarnation'], '5'],
      [original.headers['x-workspace-incarnation'], 'not-an-incarnation', '5'],
      [original.headers['x-workspace-incarnation'], replacement.headers['x-workspace-incarnation'], '0'],
    ]) {
      const refused = await request(app).post('/api/reset').set({ 'X-Workspace': 'w-expired', 'If-Workspace-Generation': expected, 'X-Workspace-Previous-Incarnation': previous, 'X-Workspace-Observed-Incarnation': observed }).send({});
      expect(refused.status, JSON.stringify({ previous, observed, expected, headers: refused.headers, body: refused.body })).toBe(409);
      expect(refused.body.error).toBe('workspace_reset');
    }
    const recovered = await request(app).post('/api/reset').set({ 'X-Workspace': 'w-expired', 'If-Workspace-Generation': '5', 'X-Workspace-Previous-Incarnation': original.headers['x-workspace-incarnation'], 'X-Workspace-Observed-Incarnation': replacement.headers['x-workspace-incarnation'] }).send({});
    expect(recovered.status).toBe(200);
    expect(recovered.body).toMatchObject({ reset: true, recreated: true, generation: 2 });
    expect(recovered.headers['x-workspace-incarnation']).toBe('c'.repeat(32));
  });

  it('a matching generation with stale proof performs an ordinary Reset, not a recovery', async () => {
    const app = createApp({ webDist: '/nonexistent', env: {} });
    const current = await request(app).get('/api/info').set('X-Workspace', 'w-current-proof');
    await request(app).post('/api/reset').set({ 'X-Workspace': 'w-current-proof', 'If-Workspace-Generation': '0' }).send({});
    const reset = await request(app).post('/api/reset').set({ 'X-Workspace': 'w-current-proof', 'If-Workspace-Generation': '1', 'X-Workspace-Previous-Incarnation': 'a'.repeat(32), 'X-Workspace-Observed-Incarnation': current.headers['x-workspace-incarnation'] }).send({});
    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({ reset: true, generation: 2 });
    expect(reset.body.recreated).toBeUndefined();
    expect(reset.headers['x-workspace-incarnation']).toBe(current.headers['x-workspace-incarnation']);
  });

  it('bounded tombstone capacity cannot restart a retained generation without Start over proof', async () => {
    const tokens = Array.from({ length: 8 }, (_, n) => String(n + 1).repeat(32));
    const spaces = createWorkspaces({ max: 1, incarnation: () => tokens.shift() });
    const app = createApp({ workspaces: spaces, webDist: '/nonexistent', env: {} });
    await request(app).post('/api/reset').set({ 'X-Workspace': 'w-capacity', 'If-Workspace-Generation': '0' }).send({});
    const original = await request(app).get('/api/info').set('X-Workspace', 'w-capacity');
    await request(app).get('/api/info').set('X-Workspace', 'w-other');
    const retained = await request(app).get('/api/info').set('X-Workspace', 'w-capacity');
    expect(retained.headers['x-workspace-generation']).toBe('1');
    await request(app).get('/api/info').set('X-Workspace', 'w-other');
    await request(app).get('/api/info').set('X-Workspace', 'w-other-2');
    const replaced = await request(app).get('/api/info').set('X-Workspace', 'w-capacity');
    expect(replaced.headers['x-workspace-generation']).toBe('0');
    const withoutProof = await request(app).post('/api/reset').set({ 'X-Workspace': 'w-capacity', 'If-Workspace-Generation': '1' }).send({});
    expect(withoutProof.status).toBe(409);
    const recovered = await request(app).post('/api/reset').set({ 'X-Workspace': 'w-capacity', 'If-Workspace-Generation': '1', 'X-Workspace-Previous-Incarnation': original.headers['x-workspace-incarnation'], 'X-Workspace-Observed-Incarnation': replaced.headers['x-workspace-incarnation'] }).send({});
    expect(recovered.status).toBe(200);
    expect(recovered.body).toMatchObject({ reset: true, recreated: true, generation: 1 });
  });

  it('an older mode change cannot replace a newer acknowledged mode', async () => {
    const app = make();
    const initial = await request(app).get('/api/info').set('X-Workspace', 'mode-race');
    const older = Number(initial.headers['x-workspace-change']) + 1;
    const newer = older + 1;
    const mock = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-race', 'X-Workspace-Change': String(newer) }).send({ source: 'mock' });
    expect(mock.status).toBe(200);
    expect(mock.body).toEqual({ source: 'mock', realAvailable: true });
    const stale = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-race', 'X-Workspace-Change': String(older) }).send({ source: 'real' });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('stale_mode');
    expect((await request(app).get('/api/info').set('X-Workspace', 'mode-race')).body.mode).toBe('mock');
    for (const change of ['-1', 'NaN', '1.5']) {
      const malformed = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-race', 'X-Workspace-Change': change }).send({ source: 'real' });
      expect(malformed.status).toBe(400);
    }
    const repeated = await request(app).post('/api/mode').set({ 'X-Workspace': 'mode-race', 'X-Workspace-Change': String(newer) }).send({ source: 'real' });
    expect(repeated.status).toBe(409);
    expect(repeated.body.error).toBe('stale_mode');
  });
  it('unversioned mode callers keep working and are rejected when a later browser stamped', async () => {
    const app = make();
    const workspace = { 'X-Workspace': 'legacy-mode-writes' };
    const initial = await request(app).post('/api/mode').set(workspace).set('X-Workspace-Change', '1').send({ source: 'mock' });
    expect(initial.status).toBe(200);
    expect(initial.headers['x-workspace-change']).toBe('1');
    const real = await request(app).post('/api/mode').set(workspace).send({ source: 'real' });
    expect(real.status).toBe(200);
    const stale = await request(app).post('/api/mode').set(workspace).set('X-Workspace-Change', '1').send({ source: 'mock' });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('stale_mode');
    expect((await request(app).get('/api/info').set(workspace)).body.mode).toBe('real');
  });
  it('cites its spec sources and lists what it did not read', async () => {
    const s = (await request(make()).get('/api/spec')).body;
    expect(s.pages.map((p) => p.id)).toEqual(['2025-11-25', 'draft']);
    expect(s.notRead.length).toBeGreaterThan(0);
    expect(Object.keys(s.findings).length).toBeGreaterThan(8);
  });
});

describe('diagram and talk track are data served by name', () => {
  it('serves the diagram-studio/1 document by name, and 404s an unknown name without echoing it', async () => {
    const d = (await request(make()).get('/api/diagram?name=elicitation-actors')).body;
    expect(d).toMatchObject({ schema: 'diagram-studio/1', id: 'elicitation-actors' });
    expect(d.nodes.map((n) => n.id)).toEqual(['person', 'client', 'server', 'browser']);
    const nope = await request(make()).get('/api/diagram?name=sk-should-not-echo');
    expect(nope.status).toBe(404);
    expect(JSON.stringify(nope.body)).not.toContain('sk-should');
    expect(diagramByName('__proto__')).toBeNull();
    expect(diagramByName('constructor')).toBeNull();
  });
  it('with no name, the diagram follows the workspace mode (mock actors vs real-wire actors)', async () => {
    const app = make();
    const mock = (await request(app).get('/api/diagram')).body;
    expect(mock.id).toBe('elicitation-actors');
    await request(app).post('/api/mode').send({ source: 'real' });
    const real = (await request(app).get('/api/diagram')).body;
    expect(real.id).toBe('elicitation-actors-real');
    expect(real.groups.client.label).toMatch(/real SDK/);
  });
  it('serves the talk track from the same data the doc is generated from', async () => {
    expect((await request(make()).get('/api/talk-track')).body.talkTrack).toEqual(TALK_TRACK);
  });
});

describe('API', () => {
  it('runs a scenario end to end over HTTP, parks, and resumes', async () => {
    const a = request.agent(make());
    const run = (await a.post('/api/runs').send({ scenarioId: 'form-accept' })).body;
    expect(run.status).toBe('awaiting_user');
    expect(run.source).toBe('mock');
    const bad = (await a.post(`/api/runs/${run.id}/respond`).send({ action: 'accept', content: { travelers: 0 } })).body;
    expect(bad.pending.errors.travelers).toBeTruthy();
    const done = (await a.post(`/api/runs/${run.id}/respond`).send({ action: 'accept', content: { travelers: 2, date: '2026-11-30' } })).body;
    expect(done.status).toBe('done');
  });
  it('Reset fences a start which already began: its Real wire is closed and no run remains', async () => {
    const realLabs = createRealLabs();
    const workspaces = createWorkspaces({ realLabs });
    const app = createApp({ health: health(), workspaces, realLabs, webDist: '/nonexistent' });
    await request(app).post('/api/mode').set('X-Workspace', 'reset-race').send({ source: 'real' });
    // Supertest is lazy: attach the response continuation so the POST actually reaches the app.
    // Then wait for its synchronous registration before Reset, not merely for request() to return.
    // Holding the facade (not the SDK wire) makes this test deterministic: registration alone does
    // not prove start() is unresolved. A start may already be parked and send its 201 before Reset.
    const real = workspaces.get('reset-race').real;
    const actualStart = real.start;
    let releaseStart;
    const startingSettled = new Promise((resolve) => { releaseStart = resolve; });
    vi.spyOn(real, 'start').mockImplementationOnce(async (opts) => {
      const result = await actualStart(opts);
      await startingSettled;
      return result;
    });
    const starting = request(app).post('/api/runs').set('X-Workspace', 'reset-race').send({ scenarioId: 'form-accept-real' }).then((r) => r);
    await vi.waitFor(() => expect(realLabs.size()).toBe(1));
    const cleared = await request(app).post('/api/reset').set('X-Workspace', 'reset-race').send({});
    expect(cleared.body).toMatchObject({ reset: true, workspace: 'reset-race' });
    releaseStart();
    const started = await starting;
    expect(started.status).toBe(409);
    expect(started.body.error).toBe('workspace_reset');
    expect(cleared.body.generation).toBe(1);
    expect(realLabs.size()).toBe(0);
    expect(workspaces.get('reset-race').list()).toEqual([]);
    expect((await request(app).get('/api/runs').set('X-Workspace', 'reset-race')).body.runs).toEqual([]);
    const next = await request(app).post('/api/runs').set('X-Workspace', 'reset-race').set('X-Workspace-Generation', cleared.body.generation).send({ scenarioId: 'form-accept-real', autopilot: true });
    expect(next.status).toBe(201);
    expect(next.body.outcome).toMatch(/Booked 4 traveler/);
  });
  it('workspace eviction closes and unregisters its Real wire handlers', async () => {
    const realLabs = createRealLabs();
    const workspaces = createWorkspaces({ realLabs, max: 1 });
    const app = createApp({ health: health(), workspaces, realLabs, webDist: '/nonexistent', env: {} });
    await request(app).post('/api/mode').set('X-Workspace', 'evicted-wire').send({ source: 'real' });
    const started = await request(app).post('/api/runs').set('X-Workspace', 'evicted-wire').send({ scenarioId: 'form-accept-real', autopilot: true });
    expect(started.status).toBe(201);
    expect(realLabs.size()).toBe(1);
    workspaces.get('a-different-workspace');
    expect(realLabs.size()).toBe(0);
    const oldWire = await request(app).get(`/mcp/real/${started.body.id}`);
    expect(oldWire.status).toBe(404);
    expect(oldWire.body).toEqual({ error: 'not_found' });
  });
  it('Reset fences a delayed old start before it can register, without consuming a newer start', async () => {
    const app = make();
    await request(app).post('/api/reset').set('X-Workspace', 'delayed-start').set('If-Workspace-Generation', '0').send({});
    const malformed = await request(app).post('/api/runs').set('X-Workspace', 'delayed-start').set('X-Workspace-Generation', 'NaN').send({ scenarioId: 'form-accept' });
    expect(malformed.status).toBe(409);
    expect(malformed.body.error).toBe('workspace_reset');
    expect((await request(app).get('/api/runs').set('X-Workspace', 'delayed-start')).body.runs).toEqual([]);
    const old = await request(app).post('/api/runs').set('X-Workspace', 'delayed-start').set('X-Workspace-Generation', '0').send({ scenarioId: 'form-accept' });
    expect(old.status).toBe(409);
    expect(old.body.error).toBe('workspace_reset');
    expect(old.headers['x-workspace-generation']).toBe('1');
    const next = await request(app).post('/api/runs').set('X-Workspace', 'delayed-start').set('X-Workspace-Generation', '1').send({ scenarioId: 'form-accept', autopilot: true });
    expect(next.status).toBe(201);
    expect(next.body.outcome).toMatch(/Booked 4 traveler/);
    // An out-of-order retry of the old Reset cannot clear the new generation's run.
    const repeated = await request(app).post('/api/reset').set('X-Workspace', 'delayed-start').set('If-Workspace-Generation', '0').send({});
    expect(repeated.status).toBe(409);
    expect(repeated.body.error).toBe('workspace_reset');
    expect(repeated.headers['x-workspace-generation']).toBe('1');
    expect((await request(app).get('/api/runs').set('X-Workspace', 'delayed-start')).body.runs.map((r) => r.id)).toEqual([next.body.id]);
  });
  it('validates input, with honest status codes, and never echoes what was typed', async () => {
    const a = request.agent(make());
    expect((await a.post('/api/runs').send({})).status).toBe(400);
    expect((await a.post('/api/runs').send({ scenarioId: 'nope' })).body.error).toBe('unknown_scenario');
    for (const inherited of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      const r = await a.post('/api/runs').send({ scenarioId: inherited });
      expect([inherited, r.status, r.body.error]).toEqual([inherited, 400, 'unknown_scenario']);
    }
    const caps = await a.post('/api/runs').send({ scenarioId: 'form-accept', caps: { 'sk-live-ABCDEF123456': {} } });
    expect(caps.body.error).toBe('bad_caps');
    expect(JSON.stringify(caps.body)).not.toContain('ABCDEF123456');
    expect((await a.post('/api/runs').send({ scenarioId: 'form-accept', autopilot: 'delete' })).body.error).toBe('bad_autopilot');
    expect((await a.post('/api/runs').send({ scenarioId: 'form-accept', user: 'Alice1' })).body.error).toBe('bad_user');
    expect((await a.post('/api/runs/none/respond').send({ action: 'cancel' })).status).toBe(404);
    expect((await a.get('/api/runs/none')).status).toBe(404);
    const bad = await a.post('/api/runs').set('content-type', 'application/json').send('{"scenarioId": ');
    expect(bad.status).toBe(400); expect(bad.body.error).toBe('bad_json');
    expect((await a.post('/api/runs').send({ scenarioId: 'form-accept', pad: 'x'.repeat(200_000) })).status).toBe(413);
  });
  it('every unknown path and method answers fixed JSON that does not echo the path', async () => {
    const app = make();
    for (const [method, url] of [['get', '/api/sk-secret-path-12345'], ['post', '/nope/sk-secret-path-12345'], ['put', '/api/runs/sk-secret-path-12345'], ['delete', '/x']]) {
      const r = await request(app)[method](url).send({});
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: 'not_found' });
      expect(r.text).not.toContain('secret-path');
    }
  });
});

describe('safety (rules: loopback, host check, same-origin, zero outbound)', () => {
  it('refuses a non-loopback Host and cross-origin writes', async () => {
    const app = make();
    expect((await request(app).get('/api/health').set('Host', 'evil.invalid')).status).toBe(403);
    const post = (origin) => request(app).post('/api/reset').set('Host', '127.0.0.1:6800').set('Origin', origin).send({});
    expect((await post('http://127.0.0.1:6800')).status).toBe(200);
    expect((await post('https://evil.invalid')).status).toBe(403);
    expect((await request(app).post('/api/reset').set('Sec-Fetch-Site', 'cross-site').send({})).status).toBe(403);
  });
  it('a full run of every scenario makes zero outbound attempts, even URL scenarios (a URL is shown, never fetched)', async () => {
    expect((await netguardSelfTest()).ok).toBe(true);
    const g = installNetguard();
    const a = request.agent(make());
    for (const id of ['url-create', 'url-required', 'bad-leaky-url', 'bad-idn-http', 'phish-vulnerable']) expect((await a.post('/api/runs').send({ scenarioId: id, autopilot: true })).status).toBe(201);
    expect(g.attempts).toEqual([]);
    g.restore();
  });
  describe('POST /api/gateway-check is gated by the mode', () => {
    // A loopback stand-in for the gateway door: counts every request, answers the MCP handshake, tools/list and a policy refusal.
    const stub = async () => {
      const hits = [];
      const srv = http.createServer((req, res) => {
        let body = ''; req.on('data', (c) => { body += c; });
        req.on('end', () => {
          const m = body ? JSON.parse(body) : {};
          hits.push(m.method ?? req.method);
          if (m.id === undefined) { res.writeHead(202).end(); return; }
          const out = { jsonrpc: '2.0', id: m.id };
          if (m.method === 'initialize') out.result = { protocolVersion: '2025-06-18', serverInfo: { name: 'stub-door' }, capabilities: {} };
          else if (m.method === 'tools/list') out.result = { tools: [{ name: 'echo', description: 'stub' }] };
          else out.error = { code: -32000, message: 'refused by policy' };
          res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's1' }).end(JSON.stringify(out));
        });
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      return { hits, url: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => srv.close(r)) };
    };
    const withGatewayEnv = async (url, fn) => {
      const keys = { STANDALONE_ENV: '/nonexistent/lab-env', MEL_GW_URL: url, MEL_GW_APPS: 'lab-door', MEL_GW_KEY_LAB_AGENT: 'test-key-not-a-secret' };
      const saved = Object.fromEntries(Object.keys(keys).map((k) => [k, process.env[k]]));
      Object.assign(process.env, keys);
      try { return await fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
    };
    it('Mock (the served container: no MEL_GW_ENABLED): 409 mock_mode, zero outbound attempts under the real netguard, the gateway never reached', async () => {
      const gw = await stub();
      const g = installNetguard();
      try {
        await withGatewayEnv(gw.url, async () => {
          const res = await request(make()).post('/api/gateway-check').send({});
          expect(res.status).toBe(409);
          expect(res.body.error).toBe('mock_mode');
          expect(g.attempts).toEqual([]);
          expect(gw.hits).toEqual([]);
        });
      } finally { g.restore(); await gw.close(); }
    });
    it('MEL_GW_ENABLED=1 but no door settings: 409 real_not_available; the flag alone opens nothing', async () => {
      const saved = process.env.MEL_GW_ENABLED; process.env.MEL_GW_ENABLED = '1';
      try {
        const res = await request(make(undefined, { env: { MEL_GW_ENABLED: '1', STANDALONE_ENV: '/nonexistent/lab-env' } })).post('/api/gateway-check').send({});
        expect(res.status).toBe(409);
        expect(res.body.error).toBe('real_not_available');
      } finally { if (saved === undefined) delete process.env.MEL_GW_ENABLED; else process.env.MEL_GW_ENABLED = saved; }
    });
    it('MEL_GW_ENABLED=1 with door settings: /api/info reports the card available and the check performs the probe against the loopback stub door', async () => {
      const gw = await stub();
      const g = installNetguard();
      try {
        await withGatewayEnv(gw.url, async () => {
          const app = make(undefined, { env: { ...process.env, MEL_GW_ENABLED: '1' } });
          const info = (await request(app).get('/api/info')).body;
          expect(info.gatewayCheck).toEqual({ available: true, reason: null });
          const res = await request(app).post('/api/gateway-check').send({});
          expect(res.status).toBe(200);
          expect(res.body.listing.ok).toBe(true);
          expect(res.body.listing.tools[0].name).toBe('echo');
          expect(res.body.refusal.ok).toBe(false);
          expect(gw.hits).toContain('tools/list');
          expect(g.attempts).toEqual([]);
        });
      } finally { g.restore(); await gw.close(); }
    });
  });
  it('the self-test covers seven routes out, including a UDP connect', async () => {
    const r = await netguardSelfTest();
    expect(r.blocked).toBe(7);
    expect(r.detail).toMatch(/udp: blocked.*udp-connect: blocked/);
    installNetguard().restore();
  });
});

describe('configuration: one lab key, no bare MODE', () => {
  it('mock is the default; Live is refused with the honest message; anything else is refused', () => {
    expect(modeFrom({})).toBe('mock');
    expect(modeFrom({ MEL_LAB_MODE: '' })).toBe('mock');
    expect(modeFrom({ MEL_LAB_MODE: 'mock' })).toBe('mock');
    expect(() => modeFrom({ MEL_LAB_MODE: 'live' })).toThrow(LIVE_REFUSAL);
    expect(() => modeFrom({ MEL_LAB_MODE: 'bogus' })).toThrow(/only has mock/);
    expect(modeFrom({ MODE: 'live' })).toBe('mock'); // another app's MODE does not switch this one
  });
  it('ports stay inside 6800-6849 and off the reserved list; a wildcard bind needs the opt-in', () => {
    expect(resolvePort({})).toBe(6800);
    expect(resolvePort({ PORT: '6849' })).toBe(6849);
    for (const p of ['6850', '6799', '8080', '5173', '4600', 'abc', '68.5']) expect(() => resolvePort({ PORT: p }), p).toThrow();
    expect(portProblem(4840)).toMatch(/reserved/);
    expect(() => assertBindAllowed('0.0.0.0', {})).toThrow(/loopback only/);
    expect(assertBindAllowed('0.0.0.0', { MEL_LAB_BIND: '0.0.0.0' })).toBe('0.0.0.0');
    expect(assertBindAllowed('127.0.0.1', {})).toBe('127.0.0.1');
  });
  it('the shared settings file: only this lab\'s key is taken, and an environment value wins', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mel-settings-'));
    const file = path.join(dir, '.env');
    fs.writeFileSync(file, 'MEL_LAB_MODE=mock\nOTHER_APP_SECRET=zzz\nMODE=live\nPORT=1\n');
    expect(readSharedSettings(file)).toEqual({ MEL_LAB_MODE: 'mock' });
    const env = { STANDALONE_ENV: file };
    applySharedSettings(env);
    expect(env).toEqual({ STANDALONE_ENV: file, MEL_LAB_MODE: 'mock' });
    const set = { MEL_LAB_MODE: 'x' }; applySharedSettings(set, file);
    expect(set.MEL_LAB_MODE).toBe('x');
    expect(readSharedSettings(path.join(dir, 'missing'))).toEqual({});
    fs.rmSync(dir, { recursive: true });
  });
  it('the doctor passes on a clean setup and fails on a bad port or mode', async () => {
    expect(allPassed(await runChecks({ env: { STANDALONE_ENV: '/nonexistent' } }))).toBe(true);
    expect(allPassed(await runChecks({ env: { PORT: '80' } }))).toBe(false);
    expect(allPassed(await runChecks({ env: { MEL_LAB_MODE: 'live' } }))).toBe(false);
  });
});

describe('rule 13: one workspace never touches another', () => {
  const ws = (app, id) => ({ get: (u) => request(app).get(u).set('X-Workspace', id), post: (u, b = {}) => request(app).post(u).set('X-Workspace', id).send(b) });
  it('each workspace has its own runs and reset; the default is "default"', async () => {
    const app = make();
    const a = ws(app, 'tab-a'); const b = ws(app, 'tab-b');
    await a.post('/api/runs', { scenarioId: 'form-accept' }); // A has a parked run
    expect((await b.get('/api/runs')).body.runs).toHaveLength(0);
    expect((await b.post('/api/reset')).body).toMatchObject({ reset: true, workspace: 'tab-b' });
    expect((await a.get('/api/runs')).body.runs).toHaveLength(1); // B's reset did nothing to A
    expect((await a.post('/api/reset')).body).toMatchObject({ reset: true, workspace: 'tab-a' });
    expect((await a.get('/api/runs')).body.runs).toHaveLength(0); // A's own reset really clears A's runs
    expect((await request(app).get('/api/runs')).body.runs).toHaveLength(0); // no header: the "default" workspace
    expect((await request(app).post('/api/reset').send({})).body.workspace).toBe('default');
  });
  it('refuses a malformed id without echoing it, and bounds the store', async () => {
    const app = make();
    for (const bad of ['../../etc', 'A'.repeat(41), 'has space', 'UPPER', '']) {
      const r = await request(app).get('/api/runs').set('X-Workspace', bad);
      expect(r.status, bad).toBe(400);
      expect(r.body).toEqual({ error: 'bad_workspace' });
    }
    expect(workspaceFrom({ headers: {} })).toBe('default');
    expect(workspaceFrom({ headers: { 'x-workspace': ['a', 'b'] } })).toBeNull();
    let t = 0;
    const spaces = createWorkspaces({ now: () => new Date(t), max: 2, idleMs: 1000 });
    const first = spaces.get('a'); spaces.get('b'); spaces.get('c');
    expect(spaces.size()).toBe(2); expect(spaces.get('a')).not.toBe(first);
    t = 5000; spaces.get('z'); expect(spaces.size()).toBe(1);
  });
});

describe('shelf link', () => {
  it('serves /api/shelf from SHELF_URL with no web build, and refuses POST', async () => {
    const prev = process.env.SHELF_URL;
    process.env.SHELF_URL = 'https://shelf.example:8443/';
    try {
      const res = await request(make()).get('/api/shelf');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ shelfUrl: 'https://shelf.example:8443' });
      expect((await request(make()).post('/api/shelf').send({})).status).not.toBe(200);
    } finally {
      if (prev === undefined) delete process.env.SHELF_URL; else process.env.SHELF_URL = prev;
    }
  });
});
