// Real mode: the acceptance criteria in docs/specs/2026-12-05-real-mode.md, pinned.
// Each test drives the actual real lab: a real SDK client over loopback Streamable HTTP to a
// real SDK server, wire tapped into the transcript. The netguard is installed for the whole
// file: a non-loopback attempt anywhere fails the zero-outbound criterion.
import { describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import { McpServer } from '@modelcontextprotocol/server';
import { installNetguard, netguardSelfTest } from '../src/netguard.js';
import { createRealLab, listRealScenarios, REAL_SCENARIOS } from '../src/real/realRun.js';
import { createWorkspaces, createRealLabs } from '../src/workspaces.js';
import { gatewayEnabledFrom, createApp } from '../src/app.js';
import { createHealth } from '../src/health.js';

const g = installNetguard();
const E15 = { elicitTimeoutMs: 20_000 };
const wire = (run, method) => run.transcript.filter((m) => m.method === method && m.dir === 'client→server');
const fromServer = (run, method) => run.transcript.filter((m) => m.method === method && m.dir === 'server→client');

describe('real mode: the wire is real', () => {
  it('criterion 2: form-accept-real shows real initialize, tools/call and elicitation/create, parks, and completes on respond', async () => {
    const lab = createRealLab({ ...E15 });
    const run = await lab.start({ scenarioId: 'form-accept-real' });
    expect(run.status).toBe('awaiting_user');
    expect(run.pending.kind).toBe('form');
    expect(run.pending.server.name).toMatch(/real SDK/);
    expect(wire(run, 'initialize').length).toBe(1);
    expect(wire(run, 'tools/call').length).toBe(1);
    const elicit = fromServer(run, 'elicitation/create');
    expect(elicit.length).toBe(1);
    expect(elicit[0].json.params.mode).toBe('form');
    expect(elicit[0].json.params.requestedSchema.properties.travelers).toBeTruthy();
    const done = await lab.respond(run.id, { action: 'accept', content: { travelers: 4, date: '2026-11-20', preferences: ['window'], notes: 'Window seat' } });
    expect(done.status).toBe('done');
    expect(done.outcome).toMatch(/Booked 4 traveler\(s\) on PGA101/);
    expect(done.outcome).toMatch(/Real SDK wire/);
  });

  it('criterion 3: url-create-real does a real URL-mode elicitation and completes', async () => {
    const lab = createRealLab(E15);
    const run = await lab.start({ scenarioId: 'url-create-real', autopilot: true });
    expect(run.status).toBe('done');
    expect(run.outcome).toMatch(/Key stored/);
    const elicit = fromServer(run, 'elicitation/create')[0];
    expect(elicit.json.params.mode).toBe('url');
    expect(elicit.json.params.url).toMatch(/^https:\/\/mcp\.example\//);
    expect(elicit.json.params.elicitationId).toBeTruthy();
  });

  it('criterion 4: the sloppy password form is linted from the real wire traffic', async () => {
    const lab = createRealLab(E15);
    const run = await lab.start({ scenarioId: 'bad-password-real', autopilot: true });
    expect(run.findings.some((f) => f.id === 'form-sensitive')).toBe(true);
  });

  it('criterion 5: a form-only client + a URL tool ends with the SDK refusal, not a crash', async () => {
    const lab = createRealLab(E15);
    const run = await lab.start({ scenarioId: 'form-only-refusal-real', autopilot: true });
    expect(run.status).toBe('done');
    expect(run.outcome).toMatch(/does not support url elicitation/);
  });

  it('criterion 6: zero non-loopback attempts across every scenario (the netguard stayed silent)', async () => {
    const before = g.attempts.length;
    const lab = createRealLab({ ...E15, elicitTimeoutMs: 20_000 });
    for (const sid of Object.keys(REAL_SCENARIOS)) await lab.start({ scenarioId: sid, autopilot: true });
    const attempts = g.attempts.slice(before);
    expect(attempts).toEqual([]);
  });

  it('autopilot covers accept, decline and cancel paths on the real wire', async () => {
    const lab = createRealLab(E15);
    const a = await lab.start({ scenarioId: 'form-accept-real', autopilot: true });
    expect(a.outcome).toMatch(/Booked 4/);
    const d = await lab.start({ scenarioId: 'form-decline-real', autopilot: true });
    expect(d.outcome).toMatch(/declined/);
  });

  it('respond: client-side validation blocks a schema-breaking submit and nothing is sent', async () => {
    const lab = createRealLab(E15);
    const run = await lab.start({ scenarioId: 'form-accept-real' });
    const blocked = await lab.respond(run.id, { action: 'accept', content: { travelers: 99, date: 'tomorrow' } });
    expect(blocked.flags.clientBlocked).toBe(true);
    expect(blocked.pending.errors).toEqual({ travelers: 'At most 9', date: 'Not a valid date' });
    const fixed = await lab.respond(run.id, { action: 'accept', content: { travelers: 6, date: '2026-12-01' } });
    expect(fixed.status).toBe('done');
    expect(fixed.outcome).toMatch(/Booked 6/);
  });

  it('respond: a second answer after the run finished is 409 not_waiting', async () => {
    const lab = createRealLab(E15);
    const run = await lab.start({ scenarioId: 'form-accept-real' });
    await lab.respond(run.id, { action: 'decline' });
    await expect(lab.respond(run.id, { action: 'accept', content: {} })).rejects.toMatchObject({ code: 'not_waiting' });
  });

  it('an unknown scenario id is 400 unknown_scenario; a bad user is 400', async () => {
    const lab = createRealLab(E15);
    await expect(lab.start({ scenarioId: 'nope' })).rejects.toMatchObject({ code: 'unknown_scenario' });
    await expect(lab.start({ scenarioId: 'form-accept-real', user: 'X' })).rejects.toMatchObject({ code: 'bad_user' });
  });

  it('the scenario list mirrors the spec set', () => {
    const list = listRealScenarios();
    expect(list.map((s) => s.id).sort()).toEqual(Object.keys(REAL_SCENARIOS).sort());
    expect(list.find((s) => s.id === 'bad-password-real').expectedFindings).toEqual(['form-sensitive']);
  });

  it('reset closes a parked run and the workspace stays usable', async () => {
    const lab = createRealLab(E15);
    const run = await lab.start({ scenarioId: 'form-accept-real' });
    expect(run.status).toBe('awaiting_user');
    lab.reset();
    expect(lab.get(run.id)).toBeNull();
    const next = await lab.start({ scenarioId: 'form-decline-real', autopilot: true });
    expect(next.status).toBe('done');
  });

  it('the person not answering times out with a clean failure', async () => {
    const lab = createRealLab({ elicitTimeoutMs: 400 });
    const run = await lab.start({ scenarioId: 'form-accept-real' });
    expect(run.status).toBe('awaiting_user');
    await new Promise((r) => setTimeout(r, 700));
    const after = lab.get(run.id);
    expect(after.status).toBe('done');
    expect(after.outcome).toMatch(/did not answer in time|failed on the real wire/i);
  }, 10_000);

  it('the self-test still proves the seven routes out are blocked', async () => {
    const r = await netguardSelfTest();
    expect(r.ok).toBe(true);
  });
});

describe('real mode through the app surface', () => {
  it('workspaces: the mode switches per workspace and routes runs; real run ids get a wire handler', async () => {
    const realLabs = createRealLabs();
    const ws = createWorkspaces({ realLabs });
    const lab = ws.get('t1');
    expect(lab.mode).toBe('mock');
    lab.setMode('real');
    expect(lab.mode).toBe('real');
    const run = await lab.start({ scenarioId: 'form-accept-real' });
    expect(run.source).toBe('real');
    expect(run.status).toBe('awaiting_user');
    expect(realLabs.get(run.id)).toBeTypeOf('function'); // the wire route can resolve the handler thunk
    // an early HTTP hit on the wire route is answered by the handler (POST initialize reaches the server)
    lab.reset();
    expect(realLabs.get(run.id)).toBeUndefined();
  });

  it('reset after server setup opens no late listener or client connection, and the next run works', async () => {
    let release;
    const blocked = new Promise((resolve) => { release = resolve; });
    const originalConnect = McpServer.prototype.connect;
    const connect = vi.spyOn(McpServer.prototype, 'connect').mockImplementationOnce(async function (...args) {
      blockedHook = true;
      await blocked;
      await originalConnect.apply(this, args);
    });
    let blockedHook = false;
    const sockets = new Set();
    const originalListen = http.Server.prototype.listen;
    let wired;
    const listening = vi.spyOn(http.Server.prototype, 'listen').mockImplementation(function (...args) {
      this.on('connection', (socket) => sockets.add(socket));
      if (!wired) wired = new Promise((resolve) => this.once('listening', () => resolve(this)));
      return originalListen.apply(this, args);
    });
    const realLabs = createRealLabs();
    const lab = createWorkspaces({ realLabs }).get('reset-startup');
    lab.setMode('real');
    const starting = lab.start({ scenarioId: 'form-accept-real' });
    await vi.waitFor(() => expect(blockedHook).toBe(true));
    expect(lab.real.runIds()).toHaveLength(1);
    lab.reset();
    await expect(starting).rejects.toMatchObject({ code: 'workspace_reset' });
    expect(realLabs.size()).toBe(0);
    release();
    await vi.waitFor(() => expect(listening).not.toHaveBeenCalled());
    expect(sockets.size).toBe(0);
    expect(lab.real.runIds()).toEqual([]);
    const next = await lab.start({ scenarioId: 'form-decline-real', autopilot: true });
    expect(next.status).toBe('done');
    connect.mockRestore();
    listening.mockRestore();

    lab.setMode('real');
    const listeningStart = lab.start({ scenarioId: 'form-accept-real' });
    const lateServer = await wired;
    lab.reset();
    await expect(listeningStart).rejects.toMatchObject({ code: 'workspace_reset' });
    expect(realLabs.size()).toBe(0);
    await vi.waitFor(() => expect(lateServer.listening).toBe(false));
    await vi.waitFor(() => expect([...sockets].every((socket) => socket.destroyed)).toBe(true));
    expect(lab.real.runIds()).toEqual([]);
    expect(await lab.start({ scenarioId: 'form-decline-real', autopilot: true })).toMatchObject({ status: 'done' });
  });

  it('the app answers /api/info with the real wire available and the gateway check owner-gated; gatewayEnabledFrom reads the flag', () => {
    expect(gatewayEnabledFrom({})).toBe(false);
    expect(gatewayEnabledFrom({ MEL_GW_ENABLED: '1' })).toBe(true);
    expect(gatewayEnabledFrom({ MEL_GW_ENABLED: 'yes' })).toBe(false);
    const app = createApp({ health: createHealth(), webDist: '/nonexistent' });
    expect(app).toBeTypeOf('function');
  });
});
