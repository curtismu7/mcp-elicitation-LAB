// Agent run tab: a chat with Emma Hartley's passenger-chat-agent over the lab's REAL SDK wire.
// The Agent + Evidence details UI stays unchanged. Its prompts, hops, replies and tokens come from
// the lab-owned consoleData adapter, also ready for the shared Console kit once it is published.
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
import { CONSOLE_PROMPT_GROUPS, REAL_SERVER, caseFor, consoleDataOf } from "./consoleData.js";
import { startRun, respond as apiRespond, resetServer, postMode, getInfo } from "./api.js";

export { caseFor, consoleDataOf, hopsOf, outcomeOf, promptOf, replyOf } from "./consoleData.js";

export default function AgentRunTab({ resetKey = 0, modeChanged = async () => {}, runActive = () => {} }) {
  const [turns, setTurns] = useState([]);
  const [run, setRun] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const consoleData = consoleDataOf(run);
  // A form answer changes this same run from parked to terminal and appends its recorded hops.
  // Start that second phase fresh: useRevealedHops grows a same-key list only after a held hop,
  // while this lab's ClientDialog owns waiting instead of emitting held evidence.
  const live = useRevealedHops({ hops: consoleData.hops, runKey: run ? `${run.id}:${run.status === "awaiting_user" ? "parked" : "complete"}` : "" });
  useEffect(() => { if (live.last) setSelected(live.last.n); }, [live.revealed, run?.id]);

  useEffect(() => {
    if (!resetKey) return;
    setTurns([]); setRun(null); setSelected(null);
  }, [resetKey]);

  const cast = useMemo(() => ({
    brand: AIRLINE.name,
    agent: "passenger-chat-agent",
    person: "Emma Hartley",
  }), []);

  // The prompt is visible before the optional mode change. The page follows the server's reply,
  // never a premature local Real label. The person answers the parked elicitation in this chat.
  const ensureReal = async () => {
    const info = await getInfo();
    if (info?.source !== "real") {
      runActive(true);
      const reply = await postMode("real");
      try { sessionStorage.setItem("mel-mode-seen-real", "1"); } catch { /* suppress still protects the run */ }
      await modeChanged(reply.source);
    }
  };
  const say = async (text) => {
    const id = Date.now();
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
      await ensureReal();
      const r = await startRun({ scenarioId });
      setRun(r);
      const doneNow = r.status !== "awaiting_user";
      const rep = doneNow ? consoleDataOf(r).reply : null;
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, runId: r.id, status: r.status, working: !doneNow, ...(doneNow ? { who: rep?.who ?? "Agent", outcome: rep?.outcome ?? null, text: rep?.text ?? r.outcome ?? "", governance: governanceOf(consoleDataOf(r).hops) } : {}) } : x)));
    } catch (e) {
      setTurns((t) => t.map((x) => (x.id === id ? { id, you: text, who: "Lab server", outcome: "ERROR", text: `The lab did not answer: ${e.message}. Nothing is claimed about the call.` } : x)));
    }
    setBusy(false);
  };

  const answer = async (action, content) => {
    if (!run) return;
    setBusy(true);
    try {
      const r = await apiRespond(run.id, action, content);
      setRun(r);
      const data = consoleDataOf(r);
      const rep = data.reply;
      // A schema error can park the SAME run again with no outcome. Keep its form working.
      setTurns((t) => t.map((x) => (x.runId === r.id ? { ...x, working: !rep, ...(rep ? { who: rep.who, outcome: rep.outcome, text: rep.text, governance: governanceOf(data.hops), status: r.status } : {}) } : x)));
    } catch (e) {
      setRun(null);
      setSelected(null);
      setTurns((t) => t.map((x) => (x.runId === run.id ? { ...x, working: false, who: "Lab server", outcome: "ERROR", text: `The answer did not reach the lab: ${e.message}` } : x)));
    }
    setBusy(false);
  };

  const parked = run?.status === "awaiting_user" ? run : null;
  const last = turns[turns.length - 1];
  const lastReply = last && !last.working ? last : null;
  const working = Boolean(last?.working) || live.playing || busy;
  useEffect(() => { runActive(Boolean(run) || Boolean(last?.working) || busy); return () => runActive(false); }, [run, last, busy, runActive]);
  const chips = CONSOLE_PROMPT_GROUPS[0].items;
  const pickerGroups = CONSOLE_PROMPT_GROUPS.map((group) => ({ label: group.label, items: group.items.map((item) => ({ ...item, onPick: () => say(item.text) })) }));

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
        chips={{ label: "What to type", items: chips.map((c) => ({ ...c, onPick: () => say(c.text) })) }}
        picker={{ heading: "All prompts", label: "All prompts", groups: pickerGroups }}
        composer={{ kind: "chat", onSubmit: say, running: working, maxLength: 400, placeholder: "Type what the passenger would say" }}
      />}
      evidence={<EvidenceColumn
        views={["sequence", "reel", "topology", "tokens", "flow"]}
        hops={consoleData.hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
        working={live.playing} JsonView={Json} onReplay={live.replay} saveTurns={turns.slice(-1)} runKey={run?.id ?? ""}
        decision={lastReply && lastReply.outcome ? { outcome: lastReply.outcome, text: lastReply.text } : null}
      />}
    />
  );
}
export { resetServer, REAL_SERVER };
