// One agent and one recorded run feed Console and the unchanged Agent + Evidence Details page.
// All Console markup, styling and view memory belong to the byte-pinned shared kit.
import { useEffect, useMemo, useRef, useState } from "react";
import AgentColumn from "./agent-run/AgentColumn.jsx";
import EvidenceColumn from "./agent-run/EvidenceColumn.jsx";
import ConsoleViews from "./agent-run/ConsoleViews.jsx";
import useRevealedHops from "./agent-run/useRevealedHops.js";
import { nowOf } from "./agent-run/nowLine.js";
import { governanceOf } from "./agent-run/governance.js";
import { Json } from "./components/JsonPane.jsx";
import ClientDialog from "./ClientDialog.jsx";
import { AIRLINE } from "./brand/airlineBrand.js";
import { CONSOLE_PROMPT_GROUPS, REAL_SERVER, caseFor, consoleDataOf } from "./consoleData.js";
import { startRun, respond as apiRespond, resetServer, postMode, getInfo } from "./api.js";

export { caseFor, consoleDataOf, hopsOf, outcomeOf, promptOf, replyOf } from "./consoleData.js";

export default function AgentRunTab({ resetKey = 0, modeChanged = async () => {}, runActive = () => {}, shellBar = null }) {
  const [turns, setTurns] = useState([]);
  const [run, setRun] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const consoleData = consoleDataOf(run);
  // A form answer changes this same run from parked to terminal and appends its recorded hops.
  // Start that second phase fresh: useRevealedHops grows a same-key list only after a held hop,
  // while this lab's ClientDialog owns waiting instead of emitting held evidence.
  const live = useRevealedHops({ hops: consoleData.hops, runKey: run ? `${run.id}:${run.status === "awaiting_user" ? "parked" : "complete"}` : "" });
  useEffect(() => { if (live.last) setSelected(live.last.n); }, [live.revealed, run?.id]);

  useEffect(() => {
    if (!resetKey) return;
    generation.current += 1;
    setTurns([]); setRun(null); setSelected(null); setBusy(false);
  }, [resetKey]);

  const cast = useMemo(() => ({
    brand: AIRLINE.name,
    agent: "passenger-chat-agent",
    person: "Emma Hartley",
  }), []);

  // The prompt is visible before the optional mode change. The page follows the server's reply,
  // never a premature local Real label. The person answers the parked elicitation in this chat.
  const ensureReal = async (requestedGeneration) => {
    const info = await getInfo();
    if (generation.current !== requestedGeneration) return false;
    if (info?.source !== "real") {
      runActive(true);
      const reply = await postMode("real");
      if (generation.current !== requestedGeneration) return false;
      try { sessionStorage.setItem("mel-mode-seen-real", "1"); } catch { /* suppress still protects the run */ }
      await modeChanged(reply.source);
      if (generation.current !== requestedGeneration) return false;
    }
    return true;
  };
  const say = async (text) => {
    const id = Date.now();
    const requestedGeneration = ++generation.current;
    const scenarioId = caseFor(text);
    setTurns((t) => [...t, { id, you: text, working: true }]);
    setSelected(null);
    if (!scenarioId) {
      setTurns((t) => t.map((x) => (x.id === id ? { id, you: text, who: "Agent", outcome: null, text: "I can book a table (a form elicitation), take an API key on the server's own page (URL mode), or replay a captured credential. Try: \"Show my trip\", \"Store my API key\", or \"Replay that credential an hour later\"." } : x)));
      return;
    }
    setBusy(true);
    setRun(null); // A new prompt must never inherit the previous run's successful evidence.
    try {
      if (!await ensureReal(requestedGeneration) || generation.current !== requestedGeneration) return;
      const r = await startRun({ scenarioId });
      if (generation.current !== requestedGeneration) return;
      setRun(r);
      const doneNow = r.status !== "awaiting_user";
      const rep = doneNow ? consoleDataOf(r).reply : null;
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, runId: r.id, status: r.status, working: !doneNow, ...(doneNow ? { who: rep?.who ?? "Agent", outcome: rep?.outcome ?? null, text: rep?.text ?? r.outcome ?? "", governance: governanceOf(consoleDataOf(r).hops) } : {}) } : x)));
    } catch (e) {
      if (generation.current !== requestedGeneration) return;
      setTurns((t) => t.map((x) => (x.id === id ? { id, you: text, who: "Lab server", outcome: "ERROR", text: `The lab did not answer: ${e.message}. Nothing is claimed about the call.` } : x)));
    } finally {
      if (generation.current === requestedGeneration) setBusy(false);
    }
  };

  const startOver = async () => {
    generation.current += 1;
    setTurns([]); setRun(null); setSelected(null); setBusy(false);
    await resetServer().catch(() => {});
  };

  const answer = async (action, content) => {
    if (!run) return;
    const requestedGeneration = generation.current;
    setBusy(true);
    try {
      const r = await apiRespond(run.id, action, content);
      if (generation.current !== requestedGeneration) return;
      setRun(r);
      const data = consoleDataOf(r);
      const rep = data.reply;
      // A schema error can park the SAME run again with no outcome. Keep its form working.
      setTurns((t) => t.map((x) => (x.runId === r.id ? { ...x, working: !rep, ...(rep ? { who: rep.who, outcome: rep.outcome, text: rep.text, governance: governanceOf(data.hops), status: r.status } : {}) } : x)));
    } catch (e) {
      if (generation.current !== requestedGeneration) return;
      setRun(null);
      setSelected(null);
      setTurns((t) => t.map((x) => (x.runId === run.id ? { ...x, working: false, who: "Lab server", outcome: "ERROR", text: `The answer did not reach the lab: ${e.message}` } : x)));
    } finally {
      if (generation.current === requestedGeneration) setBusy(false);
    }
  };

  const parked = run?.status === "awaiting_user" ? run : null;
  const last = turns[turns.length - 1];
  const lastReply = last && !last.working ? last : null;
  const working = Boolean(last?.working) || live.playing || busy;
  useEffect(() => { runActive(Boolean(run) || Boolean(last?.working) || busy); return () => runActive(false); }, [run, last, busy, runActive]);
  const prompts = CONSOLE_PROMPT_GROUPS.flatMap((group) => group.items.map((item) => ({ ...item, category: group.label })));
  const chips = CONSOLE_PROMPT_GROUPS[0].items;
  const pickerGroups = CONSOLE_PROMPT_GROUPS.map((group) => ({ label: group.label, items: group.items.map((item) => ({ ...item, onPick: () => say(item.text) })) }));
  const agent = <AgentColumn
    agent={{ initials: "AI", name: cast.agent, actingFor: `${cast.person} · ${cast.brand}` }}
    now={nowOf(live)}
    live={live}
    status={working ? "running" : live.held ? "held" : lastReply ? (lastReply.outcome === "DENY" ? "refused" : "done") : "ready"}
    starter={{ title: `${cast.agent} at ${cast.brand}`, blurb: "Ask in your own words. Each prompt runs the lab's real SDK wire — a real elicitation/create comes back and you answer it right here. Show details draws every hop." }}
    turns={turns}
    scrollKey={last?.id}
    beat={parked ? <div className="chat-elicit" data-testid="chat-elicit"><ClientDialog pending={parked.pending} onRespond={(action, content) => answer(action, content)} busy={busy} /></div> : null}
    chips={{ label: "What to type", items: chips.map((c) => ({ ...c, onPick: () => say(c.text) })) }}
    picker={{ heading: "All prompts", label: "All prompts", groups: pickerGroups }}
    composer={{ kind: "chat", onSubmit: say, running: working, maxLength: 400, placeholder: "Type what the passenger would say" }}
  />;
  // The verdict follows the recorded run only after every recorded hop has been revealed.
  // A malformed terminal run has no answer hop, so the controller's full-done state is the gate.
  const decision = live.done && lastReply?.outcome ? { outcome: lastReply.outcome, text: lastReply.text } : null;
  const evidence = <EvidenceColumn
    views={["sequence", "reel", "topology", "tokens", "flow"]}
    hops={consoleData.hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
    working={live.playing} JsonView={Json} onReplay={live.replay} saveTurns={turns.slice(-1)} runKey={run?.id ?? ""}
    decision={decision}
  />;
  const shell = shellBar ?? { brand: { mark: "EL", name: "MCP Elicitation LAB" } };
  const intro = {
    title: "MCP elicitation, from request to answer",
    summary: "See how an MCP server pauses a tool call to ask the person for information or an out-of-band action. Pick a prompt, follow the recorded wire messages, and inspect only the evidence that run produced.",
    steps: [
      { label: "Ask", text: "A passenger prompt selects one of this lab’s five existing scenarios." },
      { label: "Elicit", text: "The local MCP server requests a form or URL-mode interaction when the scenario needs it." },
      { label: "Respond", text: "The client sends your answer over the same lab-local MCP wire." },
      { label: "Inspect", text: "Trace entries, tokens and the request flow come from that same run record." },
    ],
    apis: [
      { term: "tools/call", description: "The client asks the MCP server to run the selected scenario’s tool." },
      { term: "elicitation/create", description: "The server asks the client for form input or an out-of-band URL interaction during that tool call." },
      { term: "Form mode", description: "Structured fields are answered in the client dialog; sensitive values are not placed in a URL." },
      { term: "URL mode", description: "The person acts on the server’s own lab page; this lab never opens a real external URL." },
    ],
    help: { href: "https://modelcontextprotocol.io/specification/2025-06-18/client/elicitation", label: "MCP elicitation specification" },
    step: (hop) => hop.kind === "agent-reply" ? "The derived answer shown to the passenger" : hop.request?.text?.includes("elicitation/create") ? "The server asks the client to elicit from the person" : "A recorded message on the lab-local MCP wire",
  };

  return <ConsoleViews
    labId="mcp-elicitation-lab"
    prompts={prompts}
    busy={working}
    onAsk={say}
    shellBar={shell}
    agent={agent}
    run={{ hops: consoleData.hops, shown: live.shown, live, selected, onSelect: setSelected, runKey: run?.id ?? "", JsonView: Json, decision, mode: run?.source ?? "mock" }}
    layoutProps={{ labId: "mcp-elicitation-lab", evidence, onStartOver: startOver }}
    details={(slot) => <main className="agent-details" id="main" data-testid="agent-details">{slot}</main>}
    intro={intro}
  />;
}
export { resetServer, REAL_SERVER };
