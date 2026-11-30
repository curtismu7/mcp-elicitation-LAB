import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createWorkspaces, workspaceFrom } from './workspaces.js';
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

// Real mode = the shared gateway hop: an agent key from the shared settings file calling a live Privilege door.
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

// runMode is the mode the lab runs in. The served app never passes it, so it is always 'mock' (Real is not reachable in this build);
// it exists so the tests can show the gateway route is gated by the mode and not just unreachable.
export function createApp({ health = createHealth(), workspaces = createWorkspaces(), webDist = WEB_DIST, proxyHosts = new Set(), runMode = 'mock' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(makeHostCheck(proxyHosts));
  app.use(makeSameOriginWrites(proxyHosts));
  app.use((_req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });
  app.use(express.json({ limit: '100kb' }));

  // demo-health/1 (see demo-shelf docs/health-contract.md): public, GET only, no detail.
  app.use('/api/health', health.router);

  // Rule 13: the workspace id (X-Workspace, default "default") scopes the runs. A malformed id is refused, never echoed.
  app.use('/api', (req, res, next) => {
    const id = workspaceFrom(req);
    if (!id) return res.status(400).json({ error: 'bad_workspace' });
    req.lab = workspaces.get(id);
    req.workspaceId = id;
    next();
  });
  // The mode is always mock. Real is not available here and says so (rule 19): GET /api/info carries the toggle shape,
  // POST /api/mode accepts exactly {source} and refuses "real" with a clear 409, never changing the mode.
  app.get('/api/info', (_req, res) => res.set('Cache-Control', 'no-store').json({ mode: 'mock', source: 'mock', realAvailable: false, realReason: LIVE_REFUSAL, modes: ['mock', 'live'], live: { available: false, reason: LIVE_REFUSAL }, simulated: true }));
  app.post('/api/mode', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const body = req.body ?? {};
    if (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'source')) return res.status(400).json({ error: 'bad_request', message: 'the only accepted body field is { "source": "mock" | "real" }' });
    if (body.source !== 'mock' && body.source !== 'real') return res.status(400).json({ error: 'bad_source', message: 'source must be "mock" or "real"' });
    if (body.source === 'real') {
      // Gated by the run mode before anything is read: the served app is Mock, so MEL_GW_* in the environment never makes Real "available".
      if (runMode !== 'real') return res.status(409).json({ error: 'mock_mode', message: LIVE_REFUSAL, source: 'mock' });
      const door = realDoorFrom();
      if (!door) return res.status(409).json({ error: 'real_not_available', message: LIVE_REFUSAL, source: 'mock' });
      return res.json({ source: 'real', realAvailable: true, doors: door.apps, gateway: door.origin });
    }
    return res.json({ mode: 'mock', source: 'mock', realAvailable: false, realReason: LIVE_REFUSAL });
  });
  app.get('/api/shelf', (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(shelfInfo()); }); // the header "Shelf" button; before the /api 404 and outside the web-build check
  app.get('/api/spec', (_req, res) => res.json({ ...SPEC_SOURCES, findings: FINDINGS }));
  app.get('/api/talk-track', (_req, res) => res.json({ talkTrack: TALK_TRACK }));
  app.get('/api/diagram', (req, res) => {
    const doc = diagramByName(typeof req.query.name === 'string' ? req.query.name : 'elicitation-actors');
    return doc ? res.json(doc) : res.status(404).json({ error: 'not_found' });
  });
  app.get('/api/scenarios', (_req, res) => res.json({ scenarios: listScenarios() }));
  app.post('/api/reset', (req, res) => res.json({ ...req.lab.reset(), workspace: req.workspaceId }));
  app.get('/api/runs', (req, res) => res.json({ runs: req.lab.list() }));
  app.get('/api/runs/:id', (req, res) => { const r = req.lab.get(req.params.id); return r ? res.json(r) : res.status(404).json({ error: 'not_found' }); });

  const CODES = { unknown_scenario: 400, bad_caps: 400, bad_user: 400, bad_autopilot: 400, bad_action: 400, not_found: 404, not_waiting: 409 };
  const fail = (res, next, e) => (CODES[e.code] ? res.status(CODES[e.code]).json({ error: e.code, reason: e.message }) : next(e));
  app.post('/api/runs', async (req, res, next) => {
    const { scenarioId, caps, autopilot, user } = req.body ?? {};
    if (typeof scenarioId !== 'string') return res.status(400).json({ error: 'scenarioId_required' });
    try { return res.status(201).json(await req.lab.start({ scenarioId, caps, autopilot, user })); } catch (e) { return fail(res, next, e); }
  });
  app.post('/api/runs/:id/respond', async (req, res, next) => {
    const { action, content } = req.body ?? {};
    if (typeof action !== 'string') return res.status(400).json({ error: 'action_required' });
    try { return res.json(await req.lab.respond(req.params.id, { action, content })); } catch (e) { return fail(res, next, e); }
  });

  // One real gateway check: tools/list through the door, then the gateway's refusal for a tool nothing grants.
  // Gated by mode: in Mock it answers 409 before any settings read, door, netguard permit or network access.
  app.post('/api/gateway-check', async (req, res) => {
    if (runMode !== 'real') return res.status(409).json({ error: 'mock_mode', message: 'The gateway check is not available in Mock: this lab serves Mock only, so nothing is sent to a gateway.' });
    const door = realDoorFrom();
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
