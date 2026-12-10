import { workspaceFetch, workspaceGeneration, workspaceReset, nextWorkspaceChange, workspaceIncarnation } from "./workspace.js";

async function j(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.message || body.reason || body.error || `HTTP ${res.status}`), { code: body.error, status: res.status });
  return body;
}
const get = (url) => workspaceFetch(url, { method: "GET" }).then(j);
const post = (url, body, extraHeaders = {}, workspaceChange = null) => workspaceFetch(url, { method: "POST", body: JSON.stringify(body ?? {}), headers: { "X-Workspace-Generation": String(workspaceGeneration()), ...extraHeaders }, workspaceChange }).then(j);
export const getScenarios = () => get("/api/scenarios");
export const getSpec = () => get("/api/spec");
export const getInfo = () => get("/api/info");
export const getDiagram = (name) => get(name === undefined ? "/api/diagram" : `/api/diagram?name=${encodeURIComponent(name)}`);
export const getTalkTrack = () => get("/api/talk-track");
export const getRun = (id) => get(`/api/runs/${encodeURIComponent(id)}`);
export const listRuns = () => get("/api/runs");
export const startRun = (body) => post("/api/runs", body);
export const respond = (id, action, content) => post(`/api/runs/${id}/respond`, { action, content });
export const postMode = (source) => post("/api/mode", { source }, {}, nextWorkspaceChange()).catch(async (error) => {
  // A stale choice or pre-Reset write re-reads current state: never retry an obsolete write.
  if (error.code !== "workspace_reset" && error.code !== "stale_mode") throw error;
  // Reset may have answered before this old switch reached the server. Read the authoritative
  // current mode: never retry an old write or resurrect visible state for the cancelled prompt.
  return getInfo();
});
export const resetServer = async () => {
  // Own the Reset boundary here: callers that do not change a screen cannot forget to hold its
  // workspace writes. The UI's outer pending-Reset barrier batches its clearing and this request.
  const settled = workspaceReset();
  // A retained tab may know only the old process's incarnation. Start over discovers the current
  // replacement before proving that identity; the lower read itself never changes the generation.
  const previousIncarnation = workspaceIncarnation();
  const current = await workspaceFetch("/api/info", { method: "GET", resetDiscovery: true }).catch(() => null);
  const observedIncarnation = current?.headers.get("x-workspace-incarnation");
  try { return j(await workspaceFetch("/api/reset", { method: "POST", body: "{}", ...(previousIncarnation && observedIncarnation ? { incarnationProof: { previous: previousIncarnation, observed: observedIncarnation } } : {}), headers: { "If-Workspace-Generation": String(workspaceGeneration()), ...(previousIncarnation ? { "X-Workspace-Previous-Incarnation": previousIncarnation } : {}), ...(observedIncarnation ? { "X-Workspace-Observed-Incarnation": observedIncarnation } : {}) } })); }
  finally { settled(); }
};
