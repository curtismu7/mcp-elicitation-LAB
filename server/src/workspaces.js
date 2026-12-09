import { randomBytes } from 'node:crypto';
import { createLab } from './engine.js';
import { createRealLab } from './real/realRun.js';

// Rule 13: state belongs to a workspace. The browser sends its id in X-Workspace (default "default"); each browser tab picks its own,
// so one visitor's runs and Reset never touch another's. Reset clears the current workspace only. Bounded in count and idle time.
// Each workspace also carries its mode (mock | real): POST /api/mode sets it, POST /api/runs follows it.
export const WORKSPACE_RE = /^[a-z0-9-]{1,40}$/;
export const DEFAULT_WORKSPACE = 'default';

// The id from the request, or null when it is malformed (refused with 400 rather than echoed back).
export function workspaceFrom(req) {
  const raw = req.headers['x-workspace'];
  if (raw === undefined) return DEFAULT_WORKSPACE;
  return typeof raw === 'string' && WORKSPACE_RE.test(raw) ? raw : null;
}

// The real-mode wire handlers live in ONE registry shared by every workspace: a real run is a
// live MCP exchange at /mcp/real/<runId>, and the app's wire route looks the run's handler up
// here by id. Bounded; a reset or an idle sweep removes entries (the run's own close() already
// tore its client and transport down).
export function createRealLabs({ max = 200 } = {}) {
  const labs = new Map(); // runId -> () => handler (a thunk: the handler exists once drive() mounts it)
  function put(id, thunk) {
    while (labs.size >= max) labs.delete(labs.keys().next().value);
    labs.set(id, thunk);
  }
  return { put, get: (id) => labs.get(id), delete: (id) => labs.delete(id), size: () => labs.size };
}

export function createWorkspaces({ now = () => new Date(), max = 200, idleMs = 2 * 60 * 60 * 1000, realLabs = null, incarnation = () => randomBytes(16).toString('hex') } = {}) {
  const spaces = new Map(); // workspaceId -> { lab, seen }
  // Recent eviction retains the fences, never the run or wire. An expired tombstone requires the
  // same explicit Reset handshake as a process restart; a lower ordinary reply is not enough.
  const tombstones = new Map();
  function evict(k, v, t) {
    tombstones.set(k, { generation: v.lab.generation, modeChange: v.lab.modeChange, modeRequested: v.lab.modeRequested, incarnation: v.lab.incarnation, until: t + idleMs });
    if (tombstones.size > max) tombstones.delete(tombstones.keys().next().value);
    v.lab.dispose();
    spaces.delete(k);
  }
  function get(workspaceId) {
    const t = now().getTime();
    for (const [k, v] of tombstones) if (v.until <= t) tombstones.delete(k); // idle ones go first
    for (const [k, v] of spaces) if (t - v.seen > idleMs) evict(k, v, t);
    let s = spaces.get(workspaceId);
    if (!s) {
      const previous = tombstones.get(workspaceId);
      s = { lab: createWorkspaceLab({ now, realLabs, incarnation, previous }), seen: t };
      if (previous) tombstones.delete(workspaceId);
      while (spaces.size >= max) { const oldest = spaces.keys().next().value; evict(oldest, spaces.get(oldest), t); } // then the least recently used
    }
    s.seen = t;
    spaces.delete(workspaceId); spaces.set(workspaceId, s); // most recently used goes last
    return s.lab;
  }
  return { get, size: () => spaces.size };
}

// One workspace's lab: the mock engine plus the real wire engine, behind one mode + one facade
// (start routes by mode; respond/get/list/reset cover both engines).
function createWorkspaceLab({ now, realLabs, incarnation, previous }) {
  const mock = createLab({ now });
  const real = createRealLab({
    now,
    // Every real run publishes its wire handler to the shared registry so /mcp/real/<runId>
    // finds it. The thunk is resolved at request time (the handler exists once drive() mounts it).
    register: realLabs ? (id, thunk) => realLabs.put(id, thunk) : null,
  });
  const state = { mode: 'mock', generation: previous?.generation ?? 0, modeChange: previous?.modeChange ?? 0, modeRequested: previous?.modeRequested ?? 0, incarnation: incarnation() };
  const clearRuns = () => {
    const ids = real.runIds();
    const r = real.reset();
    if (realLabs) for (const id of ids) realLabs.delete(id);
    return r;
  };
  const stale = () => Object.assign(new Error('Start over cleared this operation; choose the prompt again.'), { code: 'workspace_reset' });
  const current = (generation) => {
    if (generation !== undefined && generation !== state.generation) throw stale();
  };
  return {
    get mode() { return state.mode; },
    get generation() { return state.generation; },
    get modeChange() { return state.modeChange; },
    get incarnation() { return state.incarnation; },
    setMode(m, generation, change) {
      if (change !== undefined && change <= state.modeRequested) throw Object.assign(new Error('A mode choice with this ordering stamp was already handled.'), { code: 'stale_mode' });
      current(generation);
      if (change !== undefined) state.modeRequested = change;
      state.mode = m === 'real' ? 'real' : 'mock';
      if (change !== undefined) state.modeChange = change;
      return state.mode;
    },
    async start(opts, generation) {
      // A delayed request carries the generation from before Reset: reject it before it can
      // register anything. Real registers synchronously, so a started run is also visible to Reset.
      current(generation);
      const version = state.generation;
      const run = await (state.mode === 'real' ? real.start(opts) : mock.start(opts));
      if (version !== state.generation) {
        real.cancel(run.id);
        realLabs?.delete(run.id);
        throw stale();
      }
      return run;
    },
    respond: (id, answer) => (real.get(id) ? real.respond(id, answer) : mock.respond(id, answer)),
    get: (id) => real.get(id) ?? mock.get(id),
    list: () => [...real.list(), ...mock.list()],
    reset: (expected, previousIncarnation, observedIncarnation) => {
      // Start over names both the old incarnation and the replacement actually observed in /api/info.
      // Recovery rotates the latter, so a replay of the old proof cannot clear newer work.
      const recreated = Boolean(/^[a-f0-9]{32}$/.test(previousIncarnation) && /^[a-f0-9]{32}$/.test(observedIncarnation) && previousIncarnation !== observedIncarnation && observedIncarnation === state.incarnation && Number.isSafeInteger(expected) && expected > state.generation);
      if (recreated) state.incarnation = incarnation();
      if (!recreated && expected !== undefined && expected !== state.generation) throw stale();
      state.generation += 1;
      state.modeChange = 0;
      state.modeRequested = 0;
      const r = clearRuns();
      const m = mock.reset();
      const reset = Boolean(m.reset && r.reset);
      return reset ? { reset: true, ...(recreated ? { recreated: true } : {}) } : { reset: false };
    },
    // Eviction bypasses generation/recovery validation but must still close and unregister wires.
    dispose() { clearRuns(); mock.reset(); },
    real,
    mock,
  };
}
