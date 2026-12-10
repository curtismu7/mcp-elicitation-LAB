// One agent and one recorded run feed Console and Agent + Evidence Details.
// Console markup belongs to the byte-pinned kit; run fencing belongs to this lab adapter.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ConsoleAgent from "./ConsoleAgent.jsx";
import { BUSY } from "./agent-run/beatHost.js";
import EvidenceColumn from "./agent-run/EvidenceColumn.jsx";
import ConsoleViews, { nextConsoleStep } from "./agent-run/ConsoleViews.jsx";
import useRevealedHops from "./agent-run/useRevealedHops.js";
import { nowOf } from "./agent-run/nowLine.js";
import { governanceOf } from "./agent-run/governance.js";
import { Json } from "./components/JsonPane.jsx";
import ClientDialog from "./ClientDialog.jsx";
import { AIRLINE } from "./brand/airlineBrand.js";
import { CONSOLE_PROMPT_GROUPS, REAL_SERVER, caseFor, consoleDataOf, promptOf } from "./consoleData.js";
import { startRun, respond as apiRespond, resetServer, postMode, getInfo, getRun, listRuns } from "./api.js";
import { workspaceReset } from "./workspace.js";

export { caseFor, consoleDataOf, hopsOf, outcomeOf, promptOf, replyOf } from "./consoleData.js";

export async function denyHeldRun(run, busy, respond = apiRespond) {
  if (busy) return BUSY;
  if (run?.status !== "awaiting_user" || !run.pending) return false;
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, 5000, false); });
  const cancel = respond(run.id, "cancel").then(() => true, () => false);
  try { return await Promise.race([cancel, timeout]); }
  finally { clearTimeout(timer); }
}

export default function AgentRunTab({ resetKey = 0, resetRequestRef = null, modeChanged = async () => {}, modeOrder = { current: 0 }, runActive = () => {}, resetStatus = async () => {}, shellBar = null }) {
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState("");
  const [run, setRun] = useState(null);
  const [restored, setRestored] = useState(false);
  const [pollTick, setPollTick] = useState(0);
  const [selected, setSelected] = useState(null);
  const followCursor = useRef(true);
  const [busy, setBusy] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetPending, setResetPending] = useState(false);
  const pending = useRef(new Set());
  const operation = useRef(0);
  const observedReset = useRef(resetKey);
  const resetOrder = useRef(0);
  const modeSeen = useRef(modeOrder.current);
  const resetting = useRef(null);
  const resetListening = useRef(null);
  const failedDenial = useRef(null);
  const skippedAnswer = useRef(null);
  useEffect(() => () => { operation.current += 1; }, []);
  const clearRun = () => { followCursor.current = true; setRun(null); setRestored(false); setSelected(null); };
  const selectStep = (n) => { followCursor.current = false; setSelected(n); };
  const replay = () => { followCursor.current = true; setSelected(live.shown[0]?.n ?? null); live.replay(); };
  if (modeSeen.current !== modeOrder.current) { modeSeen.current = modeOrder.current; operation.current += 1; }
  const [startOverKey, setStartOverKey] = useState(0);
  // Start over remounts the agent's steps preference with its chat. Focus the new controlled
  // composer after that commit; the kit's pre-callback ref belongs to the unmounted instance.
  useEffect(() => {
    if (startOverKey) document.querySelector('[data-testid="composer-input"]')?.focus({ preventScroll: true });
  }, [startOverKey]);
  const consoleData = consoleDataOf(run);
  // A restored record keeps one reveal generation through running, held and answered states:
  // appended evidence never starts again at hop 1 or replays the restored prefix.
  const runPhase = restored ? "restored" : run?.status === "awaiting_user" ? "parked" : "complete";
  const live = useRevealedHops({ hops: consoleData.hops, runKey: run ? `${run.id}:${runPhase}` : "", intervalMs: 900, animate: !restored });
  useEffect(() => { if (live.last && followCursor.current) setSelected(live.last.n); }, [live.revealed, run?.id]);

  // Re-show the newest recorded run without posting or replaying a prompt. The operation fence
  // and generation header prevent a late read from restoring a run after Reset or a workspace switch.
  useEffect(() => {
    let current = true;
    const generation = operation.current;
    listRuns().then(({ runs }) => {
      const recorded = Array.isArray(runs) ? runs[0] : null;
      if (!current || operation.current !== generation || !recorded) return;
      const data = consoleDataOf(recorded); const rep = data.reply;
      const prompt = CONSOLE_PROMPT_GROUPS.flatMap((group) => group.items).find((item) => item.id === recorded.scenarioId)?.text
        ?? promptOf({ id: recorded.scenarioId, title: "Recorded lab run" });
      setRun(recorded); setRestored(true);
      setTurns([{ id: `restored-${recorded.id}`, runId: recorded.id, you: prompt, status: recorded.status,
        working: recorded.status === "awaiting_user" || recorded.status === "running", who: rep?.who ?? "Agent", outcome: rep?.outcome ?? null,
        text: rep?.text ?? "", governance: rep ? governanceOf(data.hops) : null }]);
    }).catch(() => { /* No unreadable record is presented as restored evidence. */ });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!restored || run?.status !== "running") return undefined;
    let current = true;
    const generation = operation.current;
    const timer = setTimeout(() => {
      getRun(run.id).then((recorded) => {
        if (!current || operation.current !== generation) return;
        const data = consoleDataOf(recorded); const rep = data.reply;
        setRun(recorded);
        setTurns((items) => items.map((turn) => turn.runId === recorded.id ? { ...turn, status: recorded.status,
          working: recorded.status === "awaiting_user" || recorded.status === "running", who: rep?.who ?? "Agent", outcome: rep?.outcome ?? null,
          text: rep?.text ?? "", governance: rep ? governanceOf(data.hops) : null } : turn));
      }).catch((error) => {
        if (!current || operation.current !== generation) return;
        if (error?.status === 404 || error?.code === "not_found") {
          clearRun();
          setTurns((items) => items.map((turn) => turn.runId === run.id ? { ...turn, working: false, who: "Lab server", outcome: null, text: "This recorded run is no longer available. Start another prompt to run again." } : turn));
        }
      }).finally(() => { if (current && operation.current === generation && run.status === "running") setPollTick((tick) => tick + 1); });
    }, 500);
    return () => { current = false; clearTimeout(timer); };
  }, [restored, run?.id, run?.status, pollTick]);

  useEffect(() => {
    if (observedReset.current === resetKey) return;
    observedReset.current = resetKey;
    operation.current += 1; pending.current.clear();
    setTurns([]); clearRun(); setBusy(false); setDraft("");
  }, [resetKey]);

  useEffect(() => {
    const request = resetRequestRef?.current;
    if (request && resetListening.current !== request) {
      resetListening.current = request;
      // A mount can inherit an in-flight Reset after the resetKey effect above. Invalidate
      // restoration and hold prompts on that same request, including from Scenarios.
      operation.current += 1;
      resetting.current = request;
      setTurns([]); clearRun(); setBusy(false); setDraft(""); setResetPending(true);
      request.then(() => {
        if (resetListening.current === request) {
          resetting.current = null;
          setResetPending(false); setResetError("");
        }
      }, (e) => {
        if (resetListening.current === request) {
          resetting.current = null;
          setResetPending(false); setResetError(`Reset failed: ${e?.message || e}`);
        }
      });
    }
  });

  // A waiting MCP elicitation is a semantic hold even though its visible Details tag says
  // "Waiting for you". A failed cancel stays latched to this exact run: the kit otherwise lets
  // a second Reset clear without repeating the denial, which this lab must never allow.
  const denyHeld = useCallback(async () => {
    const runId = run?.id;
    if (runId && failedDenial.current === runId) return false;
    const result = await denyHeldRun(run, busy);
    failedDenial.current = result === false && run?.status === "awaiting_user" && run.pending ? runId : null;
    return result;
  }, [busy, run]);
  useEffect(() => {
    if (!run || run.status !== "awaiting_user") failedDenial.current = null;
  }, [run]);
  // Capture the public event before the pinned AgentColumn afterFail listener can clear
  // the saved chat/draft and announce success. Header clicks already stop at resetShell;
  // the pinned listener still owns the initial attempt and all ordinary Reset behavior.
  useEffect(() => {
    const onReset = (event) => {
      if (run?.status !== "awaiting_user" || !run.pending || failedDenial.current !== run.id) return;
      event.stopImmediatePropagation();
    };
    window.addEventListener("lab:top-menu-reset", onReset, true);
    return () => window.removeEventListener("lab:top-menu-reset", onReset, true);
  }, [run]);
  // Respect the visitor's Show all request when the shown hold is answered. Repeat the
  // canonical skip after the new hops commit; a normal answer keeps the shared 900ms resume.
  useEffect(() => {
    if (!run || run.id !== skippedAnswer.current || run.status === "awaiting_user") return;
    skippedAnswer.current = null;
    live.skip();
  }, [run, live.skip]);
  const finishTurn = useCallback((id, abandoned = false) => {
    if (!pending.current.delete(id)) return false;
    setBusy(pending.current.size > 0);
    if (abandoned) setTurns((items) => items.filter((turn) => turn.id !== id));
    return true;
  }, []);

  const startOver = useCallback(async (info = {}) => {
    if (resetPending) return resetting.current || resetRequestRef?.current || false;
    // The kit deliberately skips a second denial after its own failed-deny flag. This lab does
    // not permit that fallback: a still-held run can be cleared only after its denial succeeds.
    if (run?.status === "awaiting_user" && run.pending && failedDenial.current === run.id) return false;
    resetOrder.current = Number.isInteger(info.generation) ? info.generation : resetOrder.current + 1;
    modeSeen.current = ++modeOrder.current;
    operation.current += 1; pending.current.clear();
    const settled = workspaceReset(); // resetServer participates in this same outer barrier
    let barrierReleased = false;
    const releaseBarrier = () => { if (!barrierReleased) { barrierReleased = true; settled(); } };
    setBusy(false); setTurns([]); clearRun(); setDraft(""); setResetPending(true); setResetError("");
    setStartOverKey((n) => n + 1);
    runActive(false);
    if (info.story) window.dispatchEvent(new CustomEvent("story:view", { detail: { on: false } }));
    const request = resetting.current || resetRequestRef?.current || resetServer();
    const outcome = request.then(() => ({ ok: true }), (error) => ({ ok: false, error }));
    // Track the request itself, not its rejection handler: a forbidden retry may observe either
    // and must use the same settled cleanup in the finally below.
    resetting.current = request;
    if (resetRequestRef) resetRequestRef.current = request;
    try {
      const { ok, error } = await outcome;
      // Reset has settled, so read-only reconciliation and the visitor's next write may proceed.
      // Waiting for resetStatus here would deadlock that refresh behind the barrier it is reading.
      releaseBarrier();
      const message = ok ? "Started over: the conversation and workspace are cleared." : `Reset failed: ${error?.message || error || "the server did not answer"}`;
      setResetError(ok ? "" : message);
      await resetStatus(message);
      return ok;
    } finally {
      if (resetting.current === request) {
        resetting.current = null;
        if (resetRequestRef?.current === request) resetRequestRef.current = null;
        setResetPending(false);
      }
      releaseBarrier();
    }
  }, [modeOrder, resetPending, resetRequestRef, resetStatus, run, runActive]);

  const cast = useMemo(() => ({ brand: AIRLINE.name, agent: "passenger-chat-agent", person: "Emma Hartley" }), []);

  const ensureReal = async (generation) => {
    const current = () => operation.current === generation;
    const requestedAt = modeOrder.current;
    const requestedResetOrder = resetOrder.current;
    const info = await getInfo();
    if (requestedAt !== modeOrder.current) return false;
    if (current() && info?.source !== "real") {
      runActive(true);
      const reply = await postMode("real");
      if (reply.source !== "real") throw Object.assign(new Error("The lab refused the old generation's mode choice. Start over, then choose the prompt again."), { code: "workspace_reset" });
      if (!current() || requestedAt !== modeOrder.current) {
        if (requestedResetOrder !== resetOrder.current) await modeChanged("real", true);
        return false;
      }
      try { sessionStorage.setItem("mel-mode-seen-real", "1"); } catch { /* suppress still protects the run */ }
      modeSeen.current = modeOrder.current + 1;
      await modeChanged("real");
    }
    return true;
  };

  const say = async (text) => {
    if (resetPending) return;
    const id = Date.now();
    const scenarioId = caseFor(text);
    setTurns((t) => [...t, { id, you: text, working: true }]);
    setSelected(null);
    if (!scenarioId) {
      setTurns((t) => t.map((x) => (x.id === id ? { id, you: text, who: "Agent", outcome: null, text: "I can book a flight (a form elicitation), take an API key on the server's own page (URL mode), or replay a captured credential. Try: \"Show my trip\", \"Store my API key\", or \"Replay that credential an hour later\"." } : x)));
      return;
    }
    operation.current += 1;
    const generation = operation.current;
    const current = () => operation.current === generation;
    pending.current.add(id); setBusy(true); clearRun(); followCursor.current = true;
    try {
      const ready = await ensureReal(generation);
      if (!current() || !ready) { finishTurn(id, true); runActive(false); return; }
      const r = await startRun({ scenarioId });
      if (!current()) return;
      setRun(r);
      const doneNow = r.status !== "awaiting_user";
      const rep = doneNow ? consoleDataOf(r).reply : null;
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, runId: r.id, status: r.status, working: !doneNow, ...(doneNow ? { who: rep?.who ?? "Agent", outcome: rep?.outcome ?? null, text: rep?.text ?? r.outcome ?? "", governance: governanceOf(consoleDataOf(r).hops) } : {}) } : x)));
    } catch (e) {
      if (current()) {
        runActive(false);
        setTurns((t) => t.map((x) => (x.id === id ? { id, you: text, who: "Lab server", outcome: "ERROR", text: `The lab did not answer: ${e.message}. Nothing is claimed about the call.` } : x)));
      }
    } finally { if (finishTurn(id)) runActive(false); }
  };

  const answer = async (action, content) => {
    if (!run) return;
    const generation = operation.current;
    const current = () => operation.current === generation;
    setBusy(true);
    try {
      const r = await apiRespond(run.id, action, content);
      if (!current()) return;
      setRun(r);
      const data = consoleDataOf(r); const rep = data.reply;
      setTurns((t) => t.map((x) => (x.runId === r.id ? { ...x, working: !rep, ...(rep ? { who: rep.who, outcome: rep.outcome, text: rep.text, governance: governanceOf(data.hops), status: r.status } : {}) } : x)));
    } catch (e) {
      if (!current()) return;
      clearRun();
      setTurns((t) => t.map((x) => (x.runId === run.id ? { ...x, working: false, who: "Lab server", outcome: "ERROR", text: `The answer did not reach the lab: ${e.message}` } : x)));
    } finally { if (current()) setBusy(false); }
  };

  const parked = run?.status === "awaiting_user" ? run : null;
  // A hold belongs to the run, not to which shell is displaying it. The semantic hold must
  // survive the shared slot moving the mounted agent between Console and Details.
  const heldLive = parked && !busy ? { ...live, held: true } : live;
  const last = turns[turns.length - 1];
  // A turn's working flag belongs to starting its run. An in-flight answer lives in busy alone.
  // Keep the hold visible and let the kit's Reset listener call denyHeld, which returns BUSY.
  const lastReply = last && !last.working && !busy ? last : null;
  const working = Boolean(last?.working) || live.playing || busy || resetPending;
  useEffect(() => { runActive(Boolean(run) || Boolean(last?.working) || busy); return () => runActive(false); }, [run, last, busy, runActive]);
  const prompts = CONSOLE_PROMPT_GROUPS.flatMap((group) => group.items.map((item) => ({ ...item, category: group.label })));
  const stepEnabled = nextConsoleStep({ hops: consoleData.hops, live });
  const agent = <ConsoleAgent
    key={startOverKey}
    // A waiting status is presentation only. A semantic hold must reach Start over even
    // while the shared slot is moving the mounted agent between Console and Details.
    agent={{ initials: "AI", name: cast.agent, actingFor: `${cast.person} · ${cast.brand}` }}
    now={parked ? { state: "held", text: busy ? "Sending your answer" : "Waiting for your answer", announce: true } : nowOf(live)}
    live={live}
    status={working && !parked ? "running" : parked ? "held" : live.held ? "held" : lastReply ? (lastReply.outcome === "DENY" ? "refused" : "done") : "ready"}
    starter={{ title: `${cast.agent} at ${cast.brand}`, blurb: "Ask in your own words. Each prompt runs the lab's real SDK wire — a real elicitation/create comes back and you answer it right here. Show details draws every hop." }}
    turns={turns} scrollKey={last?.id}
    beat={parked ? <div className="chat-elicit" data-testid="chat-elicit"><ClientDialog pending={parked.pending} onRespond={(action, content) => answer(action, content)} busy={busy} /></div> : null}
    picker={null}
    panel={resetError ? <p className="agentcol__note notice" data-tone="warn" role="status" data-testid="reset-error"><span className="notice__body">Local clear only. {resetError}</span></p> : null}
    composer={{ kind: "chat", value: draft, onChange: setDraft, onSubmit: () => say(draft), running: working, maxLength: 400, multiLine: true, placeholder: "Type what the passenger would say", suggestions: { label: "All prompts", items: prompts }, step: { disabled: !stepEnabled, onStep: () => { if (stepEnabled) { followCursor.current = false; live.stepForward(); } }, title: stepEnabled ? "Reveal one entry from the current run; sends nothing" : live.held ? "The current step is held; answer its elicitation before revealing another entry" : "Available while an existing run is paused with another entry to reveal" } }}
  />;
  const decision = live.done && lastReply?.outcome ? { outcome: lastReply.outcome, text: lastReply.text } : null;
  const evidence = <EvidenceColumn
    hops={consoleData.hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={selectStep} onCloseDetail={() => setSelected(null)}
    working={live.playing} JsonView={Json} onReplay={replay} onSkip={() => { skippedAnswer.current = run?.id ?? null; live.skip(); }} saveTurns={turns.slice(-1)} runKey={run?.id ?? ""} decision={decision}
  />;
  const shell = shellBar ?? { brand: { mark: "EL", name: "MCP Elicitation LAB", logo: { src: "./branding/ping-identity.svg", alt: "Ping Identity" } } };
  // The pinned kit's generic afterFail path announces success and clears saved chat before it
  // reads our refused startOver result. Refuse that second event at the header boundary instead.
  // The first denial still uses the kit path; only its still-held, already-refused run is gated.
  const resetShell = {
    ...shell,
    onReset: (...args) => {
      if (run?.status === "awaiting_user" && run.pending && failedDenial.current === run.id) return false;
      return shell.onReset?.(...args);
    },
  };
  const intro = {
    title: "MCP elicitation, from request to answer",
    summary: "Elicitation means the MCP server can pause a tool call to ask you for missing details or an out-of-band interaction. In form mode, it asks for structured input; in URL mode, it asks permission to visit its own page. You can accept, decline or cancel; your answer returns to the server so the same tool call can continue. Pick a prompt, follow the recorded wire messages, and inspect only the evidence that run produced.",
    steps: [
      { label: "Ask", text: "A passenger prompt selects one of this lab’s five existing scenarios." },
      { label: "Elicit", text: "The local MCP server requests a form or URL-mode interaction when the scenario needs it." },
      { label: "Respond", text: "The client sends your answer over the same lab-local MCP wire." },
      { label: "Inspect", text: "Trace entries, tokens and the request flow come from that same run record." },
    ],
    apis: [
      { term: "tools/call", description: "The client asks the MCP server to run the selected scenario’s tool." },
      { term: "elicitation/create", description: "The server asks the client to elicit from the person in form or URL mode." },
      { term: "Form mode", description: "Structured fields are answered in the client dialog; sensitive values are not placed in a URL." },
      { term: "URL mode", description: "The person acts on the server’s own lab page; this lab never opens a real external URL." },
    ],
    help: { href: "https://modelcontextprotocol.io/specification/2025-06-18/client/elicitation", label: "MCP elicitation specification" },
    step: (hop) => hop.kind === "agent-reply" ? "The derived answer shown to the passenger" : hop.request?.text?.includes("elicitation/create") ? "The server asks the client to elicit from the person" : "A recorded message on the lab-local MCP wire",
  };

  return <ConsoleViews
    labId="/mcp-elicitation-lab/" prompts={prompts} busy={working} onFill={setDraft} onAsk={say}
    shellBar={resetShell} agent={agent} usedPrompts={turns.map((turn) => turn.you)}
    run={{ hops: consoleData.hops, shown: live.shown, live: heldLive, selected, onSelect: setSelected, runKey: run?.id ?? "", JsonView: Json, decision, mode: run?.source ?? "mock" }}
    layoutProps={{ labId: "/mcp-elicitation-lab/", evidence, onStartOver: startOver, denyHeld, heldAt: "the MCP server" }}
    details={(slot) => <main className="agent-details" id="main" data-testid="agent-details">{slot}</main>}
    intro={intro}
  />;
}
export { resetServer, REAL_SERVER };
