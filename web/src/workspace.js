// Rule 13: each browser tab gets its own workspace id, kept in sessionStorage, and sends it as X-Workspace on every API call
// that touches server state. Storage can be blocked, so a failure falls back to a per-load id.
const KEY = "mel.workspace";
const GKEY = "mcp-elicitation-workspace-generation";
const IKEY = "mcp-elicitation-workspace-incarnation";
// Order mode writes across synchronized/held-over requests within this page load. Persistence
// across page loads belongs to the server's per-workspace counter, not to a stale client stamp.
let changeSequence = 0;
let memo = null;
let cachedGeneration = null;
let incarnation = null;
let incarnationRead = false;
let synchronizing = null;
// Reset discovery intentionally has no shared read slot with an older generation's write.
let resetting = null;
let resetBoundary = 0;
let changeGate = Promise.resolve();

function restoredGeneration() {
  if (cachedGeneration !== null) return cachedGeneration;
  cachedGeneration = 0;
  try {
    const raw = window.sessionStorage.getItem(GKEY);
    if (/^\d+$/.test(raw)) cachedGeneration = Number(raw);
  } catch { /* blocked */ }
  return cachedGeneration;
}

function learn(value, change, token, proof = null) {
  // An ordinary response, even one with a recreated body, cannot lower the browser fence. The Reset
  // caller supplies the exact old/observed tokens proved by its own current-info read and request.
  const previous = workspaceIncarnation();
  const validToken = typeof token === "string" && /^[a-f0-9]{32}$/.test(token);
  const rotated = validToken && token !== proof?.previous && token !== proof?.observed;
  const recreate = Boolean(proof && typeof previous === "string" && previous === proof.previous && proof.observed && /^[a-f0-9]{32}$/.test(proof.observed) && proof.previous !== proof.observed && rotated);
  // An old read cannot learn or raise a recovered generation: only the Reset's explicit proof may
  // change incarnations. An untagged legacy response retains the ordinary monotonic counter path.
  if (previous && validToken && previous !== token && !recreate) return;
  if (recreate) { changeSequence = 0; cachedGeneration = 0; incarnation = token; try { window.sessionStorage.setItem(IKEY, token); } catch { /* blocked */ } }
  else if (typeof token === 'string' && /^[a-f0-9]{32}$/.test(token) && !previous) {
    incarnation = token;
    try { window.sessionStorage.setItem(IKEY, token); } catch { /* blocked */ }
  }
  if (Number.isSafeInteger(value) && value >= 0) cachedGeneration = Math.max(workspaceGeneration(), value);
  if (Number.isSafeInteger(change) && change >= 0) changeSequence = Math.max(changeSequence, change);
  try { window.sessionStorage.setItem(GKEY, String(cachedGeneration)); } catch { /* blocked */ }
}

async function json(response) {
  const body = await response.clone().json().catch(() => ({}));
  const header = response.headers?.get?.("x-workspace-generation");
  learn(header == null ? body.generation : Number(header), response.headers?.get?.("x-workspace-change") === null ? null : Number(response.headers.get("x-workspace-change")), response.headers?.get?.("x-workspace-incarnation"));
  return body;
}

async function synchronize(id) {
  if (!synchronizing) {
    const boundary = resetBoundary;
    const pending = fetch("/api/info", { headers: { "x-workspace": id } })
      .then(async (response) => { await json(response); if (boundary === resetBoundary && !resetting) verified = `${id}:${workspaceGeneration()}`; return response.ok; })
      .catch(() => false)
      .finally(() => { if (synchronizing === pending) synchronizing = null; });
    synchronizing = pending;
  }
  return synchronizing;
}

let verified = null;
const fingerprint = () => `${workspaceId()}:${workspaceGeneration()}`;
// Tests only: forget the id and generation held in memory.
export const forgetWorkspace = () => { memo = null; cachedGeneration = null; changeSequence = 0; incarnation = null; incarnationRead = false; synchronizing = null; resetting = null; resetBoundary = 0; changeGate = Promise.resolve(); verified = null; };
// Requests begun after Reset wait for its settlement, then re-read the committed generation. Older
// in-flight writes still reach the server's generation fence: delaying them cannot undo server work.
export const workspaceReset = ({ pending = true } = {}) => {
  verified = null;
  resetBoundary += 1;
  if (!pending) return;
  if (!resetting) {
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    resetting = { holds: 0, pending, release };
  }
  const boundary = resetting;
  boundary.holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (resetting !== boundary) return;
    boundary.holds -= 1;
    if (boundary.holds) return;
    resetting = null;
    boundary.release();
  };
};
export const workspaceGeneration = () => restoredGeneration();
export const workspaceIncarnation = () => {
  if (!incarnationRead) {
    try { incarnation = window.sessionStorage.getItem(IKEY); } catch { /* blocked */ }
    incarnationRead = true;
  }
  return incarnation;
};
export function workspaceChange() {
  // A server counter from an older response can only raise, never lower, the next request's id.
  return changeSequence;
}
export function nextWorkspaceChange() {
  return async () => {
    const previous = changeGate;
    let release;
    changeGate = new Promise((resolve) => { release = resolve; });
    await previous;
    const change = ++changeSequence;
    release();
    return change;
  };
}

export function workspaceId() {
  if (memo) return memo;
  try { const saved = window.sessionStorage.getItem(KEY); if (saved && /^[a-z0-9-]{1,40}$/.test(saved)) return (memo = saved); } catch { /* blocked */ }
  const bytes = new Uint8Array(8);
  (window.crypto || { getRandomValues: (a) => a.map(() => Math.floor(Math.random() * 256)) }).getRandomValues(bytes);
  memo = `w-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  try { window.sessionStorage.setItem(KEY, memo); } catch { /* blocked */ }
  return memo;
}

export async function workspaceFetch(url, opts = {}) {
  // Capture the generation before any await. Mode changes synchronize before their final stamp is
  // allocated so a fresh page cannot resend stamp 1 to a workspace with a nonzero server counter.
  // A pre-Reset write keeps its original generation; only its 409 can refuse the delayed invocation
  // without silently turning an old prompt into new work.
  const invocationGeneration = workspaceGeneration();
  const invocationBoundary = resetBoundary;
  // Reset's own read-only discovery must not wait on the Reset it is trying to prepare. No write
  // may use this escape: post-Reset calls still wait, synchronize and retain the generation fence.
  const resetDiscovery = opts.resetDiscovery === true && url === "/api/info" && opts.method === "GET";
  if (resetDiscovery) {
    // No shared synchronizing slot: an unresolved older read belongs solely to the older write.
    const response = await fetch(url, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}), "x-workspace": workspaceId() } });
    await json(response);
    if (response.ok && invocationBoundary === resetBoundary) verified = fingerprint();
    return response;
  }
  if (resetting && url !== "/api/reset" && !resetDiscovery) {
    await resetting.pending;
    if (synchronizing) await synchronizing; // an old read begun before Reset cannot validate a new generation
    verified = null; // every post-Reset caller re-reads the authoritative version before a write
  }
  const conditional = opts.headers?.["If-Workspace-Generation"] !== undefined;
  const stamped = conditional || opts.headers?.["X-Workspace-Generation"] !== undefined;
  // A persisted id may have been Reset by an earlier page. Learn its current version before the
  // first write, including the write that follows a lost Reset reply. Never bypass this gate with 0.
  // Reset is the exception: its conditional header already identifies the generation it supersedes,
  // so it must not wait behind an older generation's delayed /api/info read.
  const needsSync = !conditional || cachedGeneration === null;
  // Ordinary GETs do not synchronize first: that would hide their latency behind another request and
  // can deadlock two callers waiting for each other. An in-flight GET is already a suitable witness.
  if (stamped && needsSync && verified !== fingerprint() && !(await synchronize(workspaceId()))) return new Response(JSON.stringify({ error: "workspace_unavailable", message: "The workspace's current state could not be read; the write was not sent." }), { status: 503, headers: { "content-type": "application/json" } });
  // An older ordinary write keeps its invocation generation across that await. Never re-stamp it
  // after Reset: the server's generation fence refuses the delayed run/mode switch as workspace_reset.
  // Post-Reset callers already waited above and relearned the committed generation before arriving.
  const superseded = stamped && invocationBoundary < resetBoundary && !conditional;
  const headers = { "content-type": "application/json", ...(opts.headers || {}) };
  // Allocation is serialized only now, after this caller's own await barriers. It does not wait on
  // an older caller's network synchronization, and its zero-counter sequence remains 1, 2, ... .
  if (opts.workspaceChange) headers["X-Workspace-Change"] = String(await opts.workspaceChange());
  if (stamped && !conditional) headers["X-Workspace-Generation"] = String(superseded ? invocationGeneration : workspaceGeneration());
  if (conditional && cachedGeneration !== null) headers["If-Workspace-Generation"] = String(workspaceGeneration());
  const response = await fetch(url, { ...opts, headers: { ...headers, "x-workspace": workspaceId() } });
  // Any server reply can establish the version, including a refused stale write. Older responses
  // must not move it backwards; that lets delayed pre-reset requests be refused, not resurrected.
  const header = response.headers?.get?.("x-workspace-generation");
  const change = response.headers?.get?.("x-workspace-change");
  if (header !== null) learn(Number(header), change === null ? null : Number(change), response.headers?.get?.("x-workspace-incarnation"), url === "/api/reset" && response.ok ? opts.incarnationProof : null);
  else await json(response).catch(() => {});
  if (url === "/api/info" && response.ok && !stamped && !resetDiscovery) verified = fingerprint();
  return response;
}
