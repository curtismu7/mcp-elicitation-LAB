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

export function createWorkspaces({ now = () => new Date(), max = 200, idleMs = 2 * 60 * 60 * 1000, realLabs = null } = {}) {
  const spaces = new Map(); // workspaceId -> { lab, seen }
  function get(workspaceId) {
    const t = now().getTime();
    for (const [k, v] of spaces) if (t - v.seen > idleMs) { v.lab.reset(); spaces.delete(k); } // idle ones go first
    let s = spaces.get(workspaceId);
    if (!s) {
      s = { lab: createWorkspaceLab({ now, realLabs }), seen: t };
      while (spaces.size >= max) { const oldest = spaces.keys().next().value; spaces.get(oldest).lab.reset(); spaces.delete(oldest); } // then the least recently used
    }
    s.seen = t;
    spaces.delete(workspaceId); spaces.set(workspaceId, s); // most recently used goes last
    return s.lab;
  }
  return { get, size: () => spaces.size };
}

// One workspace's lab: the mock engine plus the real wire engine, behind one mode + one facade
// (start routes by mode; respond/get/list/reset cover both engines).
function createWorkspaceLab({ now, realLabs }) {
  const mock = createLab({ now });
  const real = createRealLab({
    now,
    // Every real run publishes its wire handler to the shared registry so /mcp/real/<runId>
    // finds it. The thunk is resolved at request time (the handler exists once drive() mounts it).
    register: realLabs ? (id, thunk) => realLabs.put(id, thunk) : null,
  });
  const state = { mode: 'mock' };
  return {
    get mode() { return state.mode; },
    setMode(m) { state.mode = m === 'real' ? 'real' : 'mock'; return state.mode; },
    start: (opts) => (state.mode === 'real' ? real.start(opts) : mock.start(opts)),
    respond: (id, answer) => (real.get(id) ? real.respond(id, answer) : mock.respond(id, answer)),
    get: (id) => real.get(id) ?? mock.get(id),
    list: () => [...real.list(), ...mock.list()],
    reset: () => {
      const ids = real.runIds();
      const r = real.reset();
      if (realLabs) for (const id of ids) realLabs.delete(id);
      const m = mock.reset();
      return { reset: Boolean(m.reset && r.reset) };
    },
    real,
    mock,
  };
}
