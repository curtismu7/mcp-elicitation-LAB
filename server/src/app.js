import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createWorkspaces, createRealLabs, workspaceFrom } from './workspaces.js';
import { listScenarios } from './scenarios.js';
import { FINDINGS } from './lint.js';
import { makeHostCheck, makeSameOriginWrites } from './safety.js';
import { createHealth } from './health.js';
import { LIVE_REFUSAL } from './config.js';
import { diagramByName } from './diagramData.js';
import { TALK_TRACK } from './talkTrack.js';
import { DEMO, SPEC_SOURCES } from './spec.js';
import { shelfInfo } from './shelfLink.js';
import { readFileSettings, doorConfig, createRealDoor } from './gatewayReal.js';
import { setAllowedOrigins } from './netguard.js';
import { createRealLab, listRealScenarios } from './real/realRun.js';

// Real mode = two things, both opt-in, neither on by default in the served container:
//  1. The real elicitation wire: a real SDK client and a real SDK server (both in this process)
//     exchange genuine MCP JSON-RPC over the lab's own loopback server; the person answers the
//     real elicitation/create requests. Needs no settings; always available.
//  2. The shared gateway hop (gatewayReal.js): an agent key from the shared settings file calling
//     a live Privilege door. Owner-gated: the process must set MEL_GW_ENABLED=1 AND the MEL_GW_*
//     settings must resolve to a door. The served Docker app never sets the flag.
export function gatewayEnabledFrom(env = process.env) { return env.MEL_GW_ENABLED === '1'; }

// The environment wins over the file: MEL_* variables overlay the parsed file text.
export function realDoorFrom(env = process.env) {
  const p = env.STANDALONE_ENV || `${env.HOME || ''}/Development/.env`;
  let text = '';
  try { text = fs.readFileSync(p, 'utf8'); } catch { /* the environment may still carry the keys */ }
  for (const [k, v] of Object.entries(env)) if (k.startsWith('MEL_GW_') && v) text += `\n${k}=${v}`;
  const cfg = doorConfig(text, 'MEL');
  return cfg.ok ? createRealDoor({ config: cfg, clientInfo: { name: 'mcp-elicitation-lab', version: '0.1.0' } }) : null;
}

export { DEMO, SPEC_SOURCES };

const WEB_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

// runMode is gone: Real availability comes from the lab itself (the elicitation wire needs no
// settings) and the gateway check is gated by MEL_GW_ENABLED + a resolvable door.
export function createApp({ health = createHealth(), workspaces = null, webDist = WEB_DIST, proxyHosts = new Set(), env = process.env, realLabs = createRealLabs() } = {}) {
  // Keep the shipped app's workspace engine and its /mcp/real/<runId> registry connected. A test
  // may supply both; previously the defaults silently dropped every Real wire registration.
  const registry = realLabs;
  const spaces = workspaces ?? createWorkspaces({ realLabs: registry });
  const app = express();
  app.disable('x-powered-by');
  app.use(makeHostCheck(proxyHosts));
  // The real-mode MCP wire route is mounted before the same-origin middleware ON PURPOSE: the
  // lab's own SDK client is not a browser, sends no Origin, and the Host check above still
  // applies (loopback or a LAB_ALLOWED_HOSTS name). Browser-facing writes stay checked below.
  // Route shape: /mcp/real/<runId (32 hex)>. The handler for that run lives in realLabs.
  app.all('/mcp/real/*', (req, res) => {
    const runId = /^\/([0-9a-f]{32})(?:\/|$)/.exec(req.url)?.[1];
    const lab = runId && registry.get(runId);
    if (!lab?.handler) return res.status(404).json({ error: 'not_found' });
    req.url = req.url.slice(`/mcp/real/${runId}`.length) || '/';
    return lab.handler(req, res);
  });
  app.use(makeSameOriginWrites(proxyHosts));
  app.use((_req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });
  app.use(express.json({ limit: '100kb' }));

  // demo-health/1 (see demo-shelf docs/health-contract.md): public, GET only, no detail.
  app.use('/api/health', health.router);

  // Rule 13: the workspace id (X-Workspace, default "default") scopes the runs. A malformed id is refused, never echoed.
  app.use('/api', (req, res, next) => {
    const id = workspaceFrom(req);
    if (!id) return res.status(400).json({ error: 'bad_workspace' });
    req.lab = spaces.get(id);
    req.workspaceId = id;
    res.set('X-Workspace-Generation', String(req.lab.generation));
    res.set('X-Workspace-Change', String(req.lab.modeChange));
    res.set('X-Workspace-Incarnation', req.lab.incarnation);
    next();
  });
  // Rule 19 shape: the mode fields stay, the values are now real. `realAvailable` is true: the
  // elicitation wire runs inside this process and needs no settings. `live` stays refused (the
  // old name for a mode this lab never had); the gateway check is a separate owner-gated flag.
  const gatewayOk = gatewayEnabledFrom(env) && Boolean(realDoorFrom(env));
  const gatewayReason = !gatewayEnabledFrom(env)
    ? 'The gateway check is owner-gated: start the lab with MEL_GW_ENABLED=1 and the MEL_GW_* settings (see the README).'
    : (realDoorFrom(env) ? null : 'Real is not configured: the MEL_GW_* settings are missing or broken.');
  app.get('/api/info', (req, res) => res.set('Cache-Control', 'no-store').json({
    mode: req.lab.mode, source: req.lab.mode, realAvailable: true, realReason: null, generation: req.lab.generation,
    real: { kind: 'in-process SDK wire', scenarios: listRealScenarios() },
    modes: ['mock', 'real'],
    live: { available: false, reason: LIVE_REFUSAL },
    simulated: true,
    gatewayCheck: { available: gatewayOk, reason: gatewayOk ? null : gatewayReason },
  }));
  app.post('/api/mode', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const body = req.body ?? {};
    if (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'source')) return res.status(400).json({ error: 'bad_request', message: 'the only accepted body field is { "source": "mock" | "real" }' });
    if (body.source !== 'mock' && body.source !== 'real') return res.status(400).json({ error: 'bad_source', message: 'source must be "mock" or "real"' });
    // A browser learns the current change id from any response. It orders two overlapping choices
    // even if the older request reaches the server last; unversioned legacy callers keep their API.
    const rawChange = req.headers['x-workspace-change'];
    if (rawChange !== undefined && (typeof rawChange !== 'string' || !/^\d+$/.test(rawChange) || !Number.isSafeInteger(Number(rawChange)))) return res.status(400).json({ error: 'bad_change', message: 'Workspace change must be a nonnegative integer.' });
    // The mode is per workspace: the runs a tab starts follow the mode that tab chose.
    try {
      req.lab.setMode(body.source, generation(req), rawChange === undefined ? req.lab.modeChange + 1 : Number(rawChange));
      // The middleware's pre-route counter is stale for an accepted write: return the learned count.
      res.set('X-Workspace-Change', String(req.lab.modeChange));
      return res.json({ source: body.source, realAvailable: true });
    } catch (e) { return fail(res, next, e); }
  });
  app.get('/api/shelf', (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(shelfInfo()); }); // the header "Shelf" button; before the /api 404 and outside the web-build check
  app.get('/api/spec', (_req, res) => res.json({ ...SPEC_SOURCES, findings: FINDINGS }));
  app.get('/api/talk-track', (_req, res) => res.json({ talkTrack: TALK_TRACK }));
  app.get('/api/diagram', (req, res) => {
    // An explicit name is honoured (and 404s if unknown, without echoing it). No name: the
    // workspace's mode picks the actors document — the real wire has its own.
    const wanted = typeof req.query.name === 'string' ? req.query.name : (req.lab.mode === 'real' ? 'elicitation-actors-real' : 'elicitation-actors');
    const doc = diagramByName(wanted);
    return doc ? res.json(doc) : res.status(404).json({ error: 'not_found' });
  });
  app.get('/api/scenarios', (req, res) => {
    // The list follows the workspace's mode: the two engines have different scenario sets.
    if (req.lab.mode === 'real') return res.json({ scenarios: listRealScenarios(), mode: 'real' });
    return res.json({ scenarios: listScenarios(), mode: 'mock' });
  });
  app.post('/api/reset', (req, res, next) => {
    try {
      const body = req.lab.reset(generation(req, true), req.headers['x-workspace-previous-incarnation'], req.headers['x-workspace-observed-incarnation']);
      // Middleware captures the version on entry. A successful Reset commits the next version;
      // reply headers must not overwrite its authoritative body with the version it superseded.
      res.set({ 'X-Workspace-Generation': String(req.lab.generation), 'X-Workspace-Change': '0', 'X-Workspace-Incarnation': req.lab.incarnation });
      res.json({ ...body, workspace: req.workspaceId, generation: req.lab.generation });
    }
    catch (e) { fail(res, next, e); }
  });
  app.get('/api/runs', (req, res) => res.json({ runs: req.lab.list() }));
  app.get('/api/runs/:id', (req, res) => { const r = req.lab.get(req.params.id); return r ? res.json(r) : res.status(404).json({ error: 'not_found' }); });

  const CODES = { unknown_scenario: 400, bad_caps: 400, bad_user: 400, bad_autopilot: 400, bad_action: 400, not_found: 404, not_waiting: 409, workspace_reset: 409, stale_mode: 409 };
  const fail = (res, next, e) => (CODES[e.code] ? res.status(CODES[e.code]).json({ error: e.code, reason: e.message }) : next(e));
  // A caller stamps a write with the generation it last read. The server rejects a delayed
  // pre-reset write, rather than guessing request ages from arrival order. Legacy callers with
  // no stamp retain their original API and are fenced once their asynchronous start completes.
  const generation = (req, conditional = false) => {
    const raw = req.headers[conditional ? 'if-workspace-generation' : 'x-workspace-generation'];
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw Object.assign(new Error('Workspace generation must be a nonnegative integer.'), { code: 'workspace_reset' });
    return Number(raw);
  };
  app.post('/api/runs', async (req, res, next) => {
    const { scenarioId, caps, autopilot, user } = req.body ?? {};
    if (typeof scenarioId !== 'string') return res.status(400).json({ error: 'scenarioId_required' });
    try {
      // The workspace's mode decides which engine runs the scenario: the mock lab or the real wire.
      return res.status(201).json(await req.lab.start({ scenarioId, caps, autopilot, user }, generation(req)));
    } catch (e) { return fail(res, next, e); }
  });
  app.post('/api/runs/:id/respond', async (req, res, next) => {
    const { action, content } = req.body ?? {};
    if (typeof action !== 'string') return res.status(400).json({ error: 'action_required' });
    try { return res.json(await req.lab.respond(req.params.id, { action, content })); } catch (e) { return fail(res, next, e); }
  });

  // One real gateway check: tools/list through the door, then the gateway's refusal for a tool nothing grants.
  // Owner-gated: MEL_GW_ENABLED=1 on the process AND the MEL_GW_* settings must resolve to a door.
  // In the served container (no flag) it answers 409 before any settings read, netguard permit or network access.
  app.post('/api/gateway-check', async (req, res) => {
    if (!gatewayEnabledFrom(env)) return res.status(409).json({ error: 'mock_mode', message: 'The gateway check is not available in Mock: this lab serves Mock only, so nothing is sent to a gateway.' });
    const door = realDoorFrom(env);
    if (!door) return res.status(409).json({ error: 'real_not_available', message: 'Real is not configured (the MEL_* settings are missing).' });
    if (req.body && Object.keys(req.body).some((k) => !['app', 'caller'].includes(k))) return res.status(400).json({ error: 'bad_request', detail: 'the only accepted body fields are { "app", "caller" }' });
    const app = String(req.body?.app || door.apps[0]);
    if (!door.apps.includes(app)) return res.status(400).json({ error: 'bad_app', detail: `app must be one of ${door.apps.join(', ')}` });
    const caller = req.body?.caller && door.callers.some((c) => c.id === req.body.caller) ? req.body.caller : door.callers[0].id;
    setAllowedOrigins([door.origin]);
    const listing = await door.list(app, caller);
    const out = { app, caller, gateway: door.origin, listing };
    if (listing.ok) out.refusal = await door.call(app, caller, 'mcp_elicitation_refusal_probe_tool', {});
    res.json(out);
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist));
    app.get('*', (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }
  // The last two handlers catch everything that is left, for every method and every path: Express's default answers ("Cannot POST /<path>")
  // would echo the path the visitor typed. Fixed JSON, no path.
  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
    return res.status(500).json({ error: 'internal_error' });
  });

  return app;
}
