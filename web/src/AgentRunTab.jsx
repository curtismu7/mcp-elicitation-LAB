// Agent run tab: a chat with Emma Hartley's passenger-chat-agent over the lab's REAL SDK wire
// (chat-first conversion, docs/specs/2026-12-05-chat-first-conversion.md; criterion 21 now that an
// agent story exists on this lab's own wire). A prompt runs one real-mode scenario: the run parks
// at a real elicitation/create and the SAME ClientDialog the Scenarios tab uses is shown in the
// chat to answer it. The reply is derived from the run's own outcome — nothing invented. The 19
// teaching scenarios stay on the Scenarios tab, unchanged.
import { useEffect, useMemo, useState } from "react";
import AgentColumn from "./agent-run/AgentColumn.jsx";
import EvidenceColumn from "./agent-run/EvidenceColumn.jsx";
import AgentRunLayout from "./agent-run/AgentRunLayout.jsx";
import useRevealedHops from "./agent-run/useRevealedHops.js";
import { nowOf } from "./agent-run/nowLine.js";
import { governanceOf } from "./agent-run/governance.js";
import { Json } from "./components/JsonPane.jsx";
import ClientDialog from "./ClientDialog.jsx";
import { AIRLINE } from "./brand/airlineBrand.js";
import { enrichHop, redact } from "./vendor/hopDetail.mjs";
import { recordedDetail } from "./evidence/calls.js";
import { startRun, respond as apiRespond, resetServer, postMode, getInfo } from "./api.js";

const REAL_SERVER = { name: "Example Concierge MCP (real SDK)", version: "0.1.0" };
// Use the kit's existing lanes. The shared hop-detail names adapter supplies the
// lab's actor names to teaching text; neither the registry nor pinned views change.
const CLIENT = "agent";
const SERVER = "mcp";
const names = { [CLIENT]: { label: "MCP client", article: "the" }, [SERVER]: { label: "MCP server", article: "the" }, page: "person" };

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

// The three fleet prompts, worded for this lab's stories, mapped to the real scenarios.
export const promptOf = (sc) => {
  if (sc.id === "form-accept-real") return "Show my trip";
  if (sc.id === "url-create-real") return "Store my API key";
  if (sc.id === "bad-leaky-url-real") return "Replay that credential an hour later";
  if (sc.id === "bad-password-real") return "Ask me for my password in a form";
  if (sc.id === "form-only-refusal-real") return "Ask for URL mode with a form-only client";
  return sc.title;
};

// Typed text -> a real scenario id. Unknown or two readings: null (the agent asks, nothing runs).
export function caseFor(text) {
  const t = String(text ?? "").toLowerCase();
  const asksTrip = /\b(show|see|view|look up|book)\b.*\b(trip|itinerary|table|booking|flight|reservation)\b|\bmy trip\b|\bbook\b/.test(t);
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
  const text = recordedDetail(redact(raw, "", run.source === "real" ? "redact" : "raw"));
  return { who: result.outcome === "ERROR" ? "Lab server" : "Agent", outcome: result.outcome, text };
}

// Hops for the evidence views, read from the run's transcript (what actually crossed the wire).
export function hopsOf(run) {
  const hops = [];
  const result = outcomeOf(run);
  const tool = toolOutcomeOf(run);
  const toolCallN = (run?.transcript ?? []).findLast((candidate) => candidate.dir === "client→server" && candidate.method === "tools/call")?.n;
  const terminalFallback = (run?.transcript ?? []).findLast((m) => m.dir === "server→client" && ["response", "error"].includes(m.kind) && m.n > (toolCallN ?? -Infinity));
  const catalog = { kinds: {
    request: { title: "{From} sends {to} an MCP message", fact: "Local MCP SDK protocol exchange; no Ping gateway or policy decision ran.", spec: { none: true, why: "{From} is the local requester; {to} is the local receiver of this MCP protocol exchange.", failure: "The MCP exchange failed." } },
    response: { title: "{From} answers {to}", fact: "Local MCP SDK protocol exchange; no Ping gateway or policy decision ran.", spec: { none: true, why: "{From} is the local responder; {to} is the local receiver. This is not a Ping policy decision.", failure: "The MCP response carries an error or refusal." } },
  } };
  for (const m of run.transcript ?? []) {
    if (m.kind === "note" || m.dir === "person" || m.dir === "browser") continue;
    const from = m.dir === "client→server" ? CLIENT : SERVER;
    const kind = m.kind === "error" || m.json?.result?.isError === true;
    const terminal = m === tool.candidate;
    const terminalMissing = tool.candidate == null && m === terminalFallback;
    const refusal = m.dir === "client→server" && m.kind === "response" && ["decline", "cancel"].includes(m.json?.result?.action) && result.verdict === "deny";
    const verdict = (m.dir === "server→client" && (terminal || terminalMissing) && result.verdict !== "ok") || refusal || kind ? result.verdict : "ok";
    hops.push(enrichHop({
      n: m.n, kind: ["response", "error"].includes(m.kind) ? "response" : "request",
      label: m.method ?? (m.kind === "response" || m.kind === "error" ? "Response" : "Message"),
      from, to: m.dir === "client→server" ? SERVER : CLIENT,
      verdict, mock: run.source !== "real", source: run.source,
      // The shared detail redactor also masks URL userinfo in text; keep saved hops identical to
      // what the on-screen form safely lets a presenter copy, rather than exposing it on export.
      request: { text: recordedDetail(JSON.stringify(m.json ?? {}, null, 2)) }, response: null,
      fact: "Local MCP SDK protocol exchange; no Ping gateway or policy decision ran.",
    }, catalog, {}, { names }));
  }
  // This summary comes from the run record, not a response received over HTTP. Never invent
  // a transport status: refuse is an honest outcome too. The MCP response stays in its own hop.
  const reply = replyOf(run);
  if (reply) hops.push({ n: Math.max(0, ...(run.transcript ?? []).map((m) => Number.isFinite(m.n) ? m.n : 0)) + 1, kind: "agent-reply", title: "The answer", label: "The answer", narrative: "The answer", from: CLIENT, to: "page", verdict: result.verdict, mock: run.source !== "real", source: run.source, request: { text: `Run outcome: ${reply.text}` }, response: null, fact: `Run outcome: ${reply.text}` });
  return hops;
}

export default function AgentRunTab({ resetKey = 0, modeChanged = async () => {}, runActive = () => {} }) {
  const [turns, setTurns] = useState([]);
  const [run, setRun] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const live = useRevealedHops({ hops: run ? hopsOf(run) : [], runKey: run?.id ?? "" });
  useEffect(() => { if (live.last) setSelected(live.last.n); }, [live.revealed, run?.id]);

  // Reset: the header button bumps resetKey; the chat starts over.
  useEffect(() => {
    if (!resetKey) return;
    setTurns([]); setRun(null); setSelected(null);
  }, [resetKey]);

  const cast = useMemo(() => ({
    brand: AIRLINE.name,
    agent: "passenger-chat-agent",
    person: "Emma Hartley",
  }), []);

  // One turn = one real run. The chat IS the real wire, so the workspace is switched to real
  // before the first run (the Scenarios tab keeps its own mode). The person answers the parked
  // elicitation in the chat.
  const ensureReal = async () => {
    const info = await getInfo();
    if (info?.source !== "real") {
      // The prompt is already visibly working, so the modal is suppressed before writing the
      // optional remembered flag and before the mode changes, even with blocked storage.
      runActive(true);
      const reply = await postMode("real");
      try { sessionStorage.setItem("mel-mode-seen-real", "1"); } catch { /* suppress still protects the run */ }
      // The scenario id, scenario list and diagram all move to Real after the successful reply.
      await modeChanged(reply.source);
    }
  };
  const say = async (text) => {
    const id = Date.now();
    const scId = caseFor(text);
    setTurns((t) => [...t, { id, you: text, working: true }]);
    setSelected(null);
    if (!scId) {
      setTurns((t) => t.map((x) => (x.id === id ? { id, you: text, who: "Agent", outcome: null, text: "I can book a table (a form elicitation), take an API key on the server's own page (URL mode), or replay a captured credential. Try: \"Show my trip\", \"Store my API key\", or \"Replay that credential an hour later\"." } : x)));
      return;
    }
    setBusy(true);
    setRun(null); // A new prompt must never inherit the previous run's successful evidence.
    try {
      await ensureReal();
      const r = await startRun({ scenarioId: scId });
      setRun(r);
      // A run that finished without parking (autopilot-style, or a run the server returned done)
      // completes its turn right here; a parked run keeps working until the person answers.
      const doneNow = r.status !== "awaiting_user";
      const rep = doneNow ? replyOf(r) : null;
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, runId: r.id, status: r.status, working: !doneNow, ...(doneNow ? { who: rep?.who ?? "Agent", outcome: rep?.outcome ?? null, text: rep?.text ?? r.outcome ?? "", governance: governanceOf(hopsOf(r)) } : {}) } : x)));
    } catch (e) {
      setTurns((t) => t.map((x) => (x.id === id ? { id, you: text, who: "Lab server", outcome: "ERROR", text: `The lab did not answer: ${e.message}. Nothing is claimed about the call.` } : x)));
    }
    setBusy(false);
  };

  // The person answered the parked elicitation: hand it to the lab, the run continues to done.
  const answer = async (action, content) => {
    if (!run) return;
    setBusy(true);
    try {
      const r = await apiRespond(run.id, action, content);
      setRun(r);
      const rep = replyOf(r);
      // A schema error can park the SAME run again with no outcome. Keep its turn working and
      // the corrected form in the chat: there is no agent answer to display yet.
      setTurns((t) => t.map((x) => (x.runId === r.id ? { ...x, working: !rep, ...(rep ? { who: rep.who, outcome: rep.outcome, text: rep.text, governance: governanceOf(hopsOf(r)), status: r.status } : {}) } : x)));
    } catch (e) {
      setRun(null); // A failed response submission has no completed run or successful evidence.
      setSelected(null);
      setTurns((t) => t.map((x) => (x.runId === run.id ? { ...x, working: false, who: "Lab server", outcome: "ERROR", text: `The answer did not reach the lab: ${e.message}` } : x)));
    }
    setBusy(false);
  };

  // The latest parked run owns the dialog; its turn stays "working" until the run completes.
  const parked = run?.status === "awaiting_user" ? run : null;
  const last = turns[turns.length - 1];
  const lastReply = last && !last.working ? last : null;
  const working = Boolean(last?.working) || live.playing || busy;
  // While the Agent's run is on screen it owns the page, including its acknowledgement. This is
  // the pinned modal's public suppress API and also works when sessionStorage is unavailable.
  useEffect(() => { runActive(Boolean(run) || Boolean(last?.working) || busy); return () => runActive(false); }, [run, last, busy, runActive]);
  const hops = run ? hopsOf(run) : [];

  const chips = [
    { id: "form-accept-real", text: promptOf({ id: "form-accept-real" }) },
    { id: "url-create-real", text: promptOf({ id: "url-create-real" }) },
    { id: "bad-leaky-url-real", text: promptOf({ id: "bad-leaky-url-real" }), stops: true },
  ];
  const pickerGroups = [
    { label: "Runs here", items: chips.map((c) => ({ id: c.id, text: c.text, onPick: () => say(c.text) })) },
    { label: "Try a case that stops", items: [
      { id: "bad-password-real", text: promptOf({ id: "bad-password-real" }), onPick: () => say(promptOf({ id: "bad-password-real" })) },
      { id: "form-only-refusal-real", text: promptOf({ id: "form-only-refusal-real" }), onPick: () => say(promptOf({ id: "form-only-refusal-real" })) },
    ] },
  ];

  return (
    <AgentRunLayout
      agent={<AgentColumn
        agent={{ initials: "AI", name: cast.agent, actingFor: `${cast.person} · ${cast.brand}` }}
        now={nowOf(live)}
        status={working ? "running" : live.held ? "held" : lastReply ? (lastReply.outcome === "DENY" ? "refused" : "done") : "ready"}
        starter={{ title: `${cast.agent} at ${cast.brand}`, blurb: "Ask in your own words. Each prompt runs the lab's real SDK wire — a real elicitation/create comes back and you answer it right here. The evidence column draws every hop." }}
        turns={turns}
        scrollKey={last?.id}
        beat={parked ? <div className="chat-elicit" data-testid="chat-elicit"><ClientDialog pending={parked.pending} onRespond={(action, content) => answer(action, content)} busy={busy} /></div> : null}
        chips={{ label: "What to type", items: chips.map((c) => ({ id: c.id, text: c.text, stops: Boolean(c.stops), onPick: () => say(c.text) })) }}
        picker={{ heading: "All prompts", label: "All prompts", groups: pickerGroups }}
        composer={{ kind: "chat", onSubmit: say, running: working, maxLength: 400, placeholder: "Type what the passenger would say" }}
      />}
      evidence={<EvidenceColumn
        views={["sequence", "reel", "topology", "tokens", "flow"]}
        hops={hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
        working={live.playing} JsonView={Json} onReplay={live.replay} saveTurns={turns.slice(-1)} runKey={run?.id ?? ""}
        decision={lastReply && lastReply.outcome ? { outcome: lastReply.outcome, text: lastReply.text } : null}
      />}
    />
  );
}
export { resetServer, REAL_SERVER };
