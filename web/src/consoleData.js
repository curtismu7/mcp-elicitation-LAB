// Lab-owned run data for the shared ConsoleViews and unchanged Agent + Evidence Details page.
// Both views read the same recorded run; no Console UI or protocol behavior lives in this adapter.
import { enrichHop, redact } from "./vendor/hopDetail.mjs";
import { recordedDetail } from "./evidence/calls.js";
import { tokensOf } from "./agent-run/tokenChain.js";

export const REAL_SERVER = { name: "Example Concierge MCP (real SDK)", version: "0.1.0" };
// Use the kit's existing lanes. The shared hop-detail names adapter supplies the
// lab's actor names to teaching text; neither the registry nor pinned views change.
const CLIENT = "agent";
const SERVER = "mcp";
const names = { [CLIENT]: { label: "MCP client", article: "the" }, [SERVER]: { label: "MCP server", article: "the" }, page: "person" };
const NO_TOKENS = "No token has been carried yet. Run a use case and each token appears here as soon as a step carries it.";
// recordedDetail deliberately keeps tokens readable in Mock. TextBlocks have no field name to
// pass to the shared redactor, so mask the same token parameters again at the Real-only boundary.
const TEXT_PARAM = /(^|[?&#\s"'])([A-Za-z][A-Za-z0-9_-]*)=([^&#\s"']*)/gm;
const TEXT_TOKENS = new Set(["access_token", "id_token", "refresh_token", "subject_token", "actor_token", "token"]);
const redactRealTextParams = (value) => {
  if (typeof value === "string") return value.replace(TEXT_PARAM, (whole, start, name) => TEXT_TOKENS.has(name.toLowerCase()) ? `${start}${name}=[redacted]` : whole);
  if (Array.isArray(value)) return value.map(redactRealTextParams);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactRealTextParams(item)]));
  return value;
};
const safeDetail = (value, source) => recordedDetail(source === "real" ? redactRealTextParams(value) : value);

// One outcome feeds the chat, the refusal/failure's resulting response hop and the answer hop.
// Earlier valid setup exchanges stay ok (done/Sent), not retroactively denied. The recorded
// elicitation action, not prose, decides a person's refusal. Only the tools/call's own well-formed
// response can complete it: an initialize response, another request ID or a bare envelope cannot.
const toolOutcomeOf = (run) => {
  const call = (run?.transcript ?? []).findLast((m) => m.dir === "client→server" && m.method === "tools/call" && ["string", "number"].includes(typeof m.json?.id));
  if (!call) return { failed: true, response: null };
  const candidate = (run?.transcript ?? []).find((m) => m.n > call.n && m.dir === "server→client" && ["response", "error"].includes(m.kind) && m.json?.id === call.json.id);
  const response = candidate;
  const shape = ["response", "error"].includes(response?.kind) && (
    (response.kind === "error" && response.json?.error != null && !Object.hasOwn(response.json, "result"))
    || (response.kind === "response" && response.json?.result != null && typeof response.json.result === "object" && !Array.isArray(response.json.result) && !Object.hasOwn(response.json, "error"))
  );
  return { failed: !shape, response: shape ? response : null, candidate };
};
export function outcomeOf(run) {
  const text = String(run?.outcome ?? "");
  const { failed: malformed, response } = toolOutcomeOf(run);
  const complete = run?.status === "done" || run?.status === "failed";
  const failed = run?.status === "failed" || /The call failed on the real wire/i.test(text) || (complete && (malformed || !text.trim()));
  const answer = [...(run?.transcript ?? [])].reverse().find((m) => m.dir === "client→server" && m.kind === "response" && ["decline", "cancel"].includes(m.json?.result?.action));
  const isError = response?.kind === "error" || response?.json?.result?.isError === true;
  const denied = !failed && (Boolean(answer) || /declined|refused|not connected|dead|chose (decline|cancel)|dismissed without a choice/i.test(text));
  const failedOutcome = failed || (isError && !denied);
  return { outcome: failedOutcome ? "ERROR" : denied ? "DENY" : "PERMIT", verdict: failedOutcome ? "error" : denied ? "deny" : "ok" };
}

// The five fleet prompts, worded for this lab's stories, mapped to its existing real scenarios.
export const promptOf = (sc) => {
  if (sc.id === "form-accept-real") return "Show my trip";
  if (sc.id === "url-create-real") return "Store my API key";
  if (sc.id === "bad-leaky-url-real") return "Replay that credential an hour later";
  if (sc.id === "bad-password-real") return "Ask me for my password in a form";
  if (sc.id === "form-only-refusal-real") return "Ask for URL mode with a form-only client";
  return sc.title;
};
export const CONSOLE_PROMPT_GROUPS = [
  { label: "Runs here", items: [
    { id: "form-accept-real", text: promptOf({ id: "form-accept-real" }), stops: false },
    { id: "url-create-real", text: promptOf({ id: "url-create-real" }), stops: false },
    { id: "bad-leaky-url-real", text: promptOf({ id: "bad-leaky-url-real" }), stops: true },
  ] },
  { label: "Try a case that stops", items: [
    { id: "bad-password-real", text: promptOf({ id: "bad-password-real" }), stops: false },
    { id: "form-only-refusal-real", text: promptOf({ id: "form-only-refusal-real" }), stops: false },
  ] },
];

// Typed text -> a real scenario id. Unknown or two readings: null (the agent asks, nothing runs).
// Exact matching includes the two prompt-picker cases not covered by the flexible phrases below.
export function caseFor(text) {
  const exact = CONSOLE_PROMPT_GROUPS.flatMap((group) => group.items).find((item) => item.text.toLowerCase() === String(text ?? "").trim().toLowerCase());
  if (exact) return exact.id;
  const t = String(text ?? "").toLowerCase();
  const asksFormattedUrl = /\b(url|form)\b.{0,12}\b(mode|client)\b|\b(mode|client)\b.{0,12}\b(url|form)\b/.test(t);
  const otherAction = /\b(and|then|plus)\b.{0,50}\b(store|save|delete|remove|cancel|decline|connect|send|update|change|ask)\b/.test(t);
  const conflictingMode = /\burl\b/.test(t) && !/\bpassword\b/.test(t);
  if (otherAction || conflictingMode) return null;
  const asksTrip = !asksFormattedUrl && (/\b(show|see|view|look up|book)\b.*\b(trip|itinerary|table|booking|flight|reservation)\b|\bmy trip\b|\bbook\b/.test(t));
  const asksKey = /\b(store|save|api key|set.?up.?key)\b/.test(t) && /\bkey\b/.test(t);
  const asksReplay = /\b(replay|replay that|captured credential|stolen token|reuse)\b/.test(t);
  const asksPassword = /\b(password)\b/.test(t) && /\b(form|ask)\b/.test(t);
  const hits = [asksTrip, asksKey, asksReplay, asksPassword].filter(Boolean).length;
  if (hits > 1) return null;
  if (asksTrip) return "form-accept-real";
  if (asksKey) return "url-create-real";
  if (asksReplay) return "bad-leaky-url-real";
  if (asksPassword) return "bad-password-real";
  return null;
}

// The reply is derived from the run (guide rule). The real run's own outcome text is the answer.
export function replyOf(run) {
  if (!run?.outcome && !["done", "failed"].includes(run?.status)) return null;
  const result = outcomeOf(run);
  const raw = run.outcome || "The run failed. Nothing is claimed.";
  // One safe reply feeds chat, the answer hop and exported turns: protocol-only masking is not
  // enough when the tool outcome echoes a URL or token.
  const text = safeDetail(redact(raw, "", run.source === "real" ? "redact" : "raw"), run.source);
  return { who: result.outcome === "ERROR" ? "Lab server" : "Agent", outcome: result.outcome, text };
}

// Every protocol row comes from the actual transcript. Person/browser events stay out of the wire
// trace, as in Details. Real records are sanitised before they enter either trace or token views.
export function consoleTraceOf(run) {
  const source = run?.source;
  return (run?.transcript ?? [])
    .filter((m) => m.kind !== "note" && m.dir !== "person" && m.dir !== "browser")
    .map((m) => ({ n: m.n, dir: m.dir, kind: m.kind, method: m.method ?? null, traceparent: m.traceparent ?? null,
      json: safeDetail(redact(m.json ?? {}, "", source === "real" ? "redact" : "raw"), source), source: source ?? null }));
}

// Hops for the evidence views, read from the run's transcript (what actually crossed the wire).
export function hopsOf(run) {
  // The existing fixtures that predate the server's explicit Mock source stay readable; newly
  // returned Mock runs always carry source themselves. Real has no compatibility fallback.
  const source = run?.source ?? "mock";
  const safe = redact(run ?? {}, "", source === "real" ? "redact" : "raw");
  const hops = [];
  const result = outcomeOf(run);
  const parked = run?.status === "awaiting_user" && run.pending;
  const tool = toolOutcomeOf(run);
  const toolCallN = safe.transcript?.findLast((candidate) => candidate.dir === "client→server" && candidate.method === "tools/call")?.n;
  const terminalFallback = safe.transcript?.findLast((m) => m.dir === "server→client" && ["response", "error"].includes(m.kind) && m.n > (toolCallN ?? -Infinity));
  const catalog = { kinds: {
    request: { title: "{From} sends {to} an MCP message", fact: "Local MCP SDK protocol exchange; no Ping gateway or policy decision ran.", spec: { none: true, why: "{From} is the local requester; {to} is the local receiver of this MCP protocol exchange.", failure: "The MCP exchange failed." } },
    response: { title: "{From} answers {to}", fact: "Local MCP SDK protocol exchange; no Ping gateway or policy decision ran.", spec: { none: true, why: "{From} is the local responder; {to} is the local receiver. This is not a Ping policy decision.", failure: "The MCP response carries an error or refusal." } },
  } };
  for (const m of safe.transcript ?? []) {
    if (m.kind === "note" || m.dir === "person" || m.dir === "browser") continue;
    const kind = m.kind === "error" || m.json?.result?.isError === true;
    // Redaction is non-mutating, so correlate by recorded sequence number rather than object identity.
    const terminal = m.n === tool.candidate?.n;
    const terminalMissing = tool.candidate == null && m === terminalFallback;
    const refusal = m.dir === "client→server" && m.kind === "response" && ["decline", "cancel"].includes(m.json?.result?.action) && result.verdict === "deny";
    const verdict = (m.dir === "server→client" && (terminal || terminalMissing) && result.verdict !== "ok") || refusal || kind ? result.verdict : "ok";
    hops.push(enrichHop({
      n: m.n, kind: ["response", "error"].includes(m.kind) ? "response" : "request",
      label: m.method ?? (m.kind === "response" || m.kind === "error" ? "Response" : "Message"), traceparent: m.traceparent ?? null,
      from: m.dir === "client→server" ? CLIENT : SERVER, to: m.dir === "client→server" ? SERVER : CLIENT,
      verdict: parked && m.method === "elicitation/create" ? "held" : verdict, mock: source !== "real", source,
      // The shared detail redactor also masks URL userinfo in text; keep saved hops identical to
      // what the on-screen form safely lets a presenter copy, rather than exposing it on export.
      request: { text: safeDetail(JSON.stringify(m.json ?? {}, null, 2), source) }, response: null,
      fact: "Local MCP SDK protocol exchange; no Ping gateway or policy decision ran.",
    }, catalog, {}, { names, tokens: source === "mock" ? "raw" : "redact" }));
  }
  // This summary comes from the run record, not a response received over HTTP. Never invent
  // a transport status: refuse is an honest outcome too. The MCP response stays in its own hop.
  const reply = replyOf(run);
  if (reply) hops.push({ n: Math.max(0, ...(safe.transcript ?? []).map((m) => Number.isFinite(m.n) ? m.n : 0)) + 1, kind: "agent-reply", title: "The answer", label: "The answer", narrative: "The answer", from: CLIENT, to: "page", verdict: result.verdict, mock: source !== "real", source, request: { text: `Run outcome: ${reply.text}` }, response: null, fact: `Run outcome: ${reply.text}` });
  return hops;
}

export function consoleDataOf(run) {
  const hops = hopsOf(run);
  return {
    source: run?.source ?? null, status: run?.status ?? null, scenarioId: run?.scenarioId ?? null,
    hops, trace: consoleTraceOf(run), tokens: tokensOf(hops), tokensEmpty: NO_TOKENS,
    outcome: run ? outcomeOf(run).outcome : null, reply: replyOf(run), promptGroups: CONSOLE_PROMPT_GROUPS,
  };
}
