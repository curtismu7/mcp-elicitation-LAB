import { useCallback, useEffect, useRef, useState } from "react";
import FlowDiagram from "./FlowDiagram.jsx";
import ClientDialog from "./ClientDialog.jsx";
import Transcript from "./Transcript.jsx";
import Findings from "./Findings.jsx";
import SpecPanel from "./SpecPanel.jsx";
import TalkTrack from "./TalkTrack.jsx";
import Json from "./components/JsonPane.jsx";
import { getDiagram, getInfo, getScenarios, getSpec, getTalkTrack, postMode, resetServer, respond, startRun } from "./api.js";
import { applyFontSize } from "./top-menu/TopMenu.jsx";
import ShellBar from "./top-menu/ShellBar.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import ModeModal from "./mode-modal/ModeModal.jsx";
import AgentRunTab from "./AgentRunTab.jsx";
import HelpDialog from "./help-dialog/HelpDialog.jsx";
import { HELP_SECTIONS } from "./helpContent";
import { workspaceId, workspaceReset } from "./workspace.js";
import fs from "node:fs";
import PrivilegeCheck from "./privilege-check/PrivilegeCheck.jsx";

const LAB_VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version || null; } catch { return null; } })();

const SPEEDS = [0.5, 1, 2, 4];
const CAPS = { default: undefined, both: { form: {}, url: {} }, form: { form: {} }, url: { url: {} }, empty: {}, none: null };
const CAP_LABEL = { default: "as the scenario sets", both: "form + url", form: "form only", url: "url only", empty: "{} (means form only)", none: "none (no elicitation)" };
const dialogKey = (run) => (run?.status === "awaiting_user" && run.pending ? `${run.id}-${run.transcript.filter((m) => m.method === "elicitation/create").length}-${run.pending.elicitationId ?? ""}` : null);
const STATUS = { running: "running", awaiting_user: "waiting for the person", done: "done", failed: "failed" };
const DIAGRAM = "elicitation-actors";
const THEME_KEY = "mce.theme";
const THEMES = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];
function initialTheme() {
  try { const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") return t; } catch { /* storage blocked */ }
  return "auto";
}
const LIVE_FALLBACK = "Live mode is not available in this lab. It stays on Mock.";
// The Real-or-mock modal's line (shared/mode-modal). The lab HAS a real wire now (a real SDK
// client and server in this process); the modal line follows the workspace's mode.
export const MOCK_LINE = "MOCK mode, simulated: the MCP server and the MCP client are both mocks inside this app, and no URL you see is ever opened or fetched. Real MCP clients were not probed, and the spec pages this lab did not read are UNVERIFIED.";
export const REAL_LINE = "REAL mode (lab-local): the MCP client and server are real SDK builds talking real MCP wire on loopback inside this app, and your answers go onto that wire. Nothing leaves this machine; the out-of-band page is still a lab object, and no URL is opened.";
const hashScenario = () => { const m = /^#scenario-([a-z0-9-]{1,40})$/.exec(window.location.hash); return m ? m[1] : null; };

export default function App() {
  const [scenarios, setScenarios] = useState([]);
  const [spec, setSpec] = useState(null);
  const [info, setInfo] = useState(null);
  const [diagram, setDiagram] = useState(null);
  const [talk, setTalk] = useState(null);
  const [scenarioId, setScenarioId] = useState("");
  const [tab, setTab] = useState(() => {
    const h = window.location.hash.replace("#", "");
    if (/^scenario-[a-z0-9-]{1,40}$/.test(h)) return "scenarios"; // hand-off links land where they did
    return ["agent", "scenarios"].includes(h) ? h : "agent"; // the default is now the chat
  });
  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash.replace("#", "");
      if (/^scenario-[a-z0-9-]{1,40}$/.test(h)) { setTab("scenarios"); setScenarioId(h.replace("scenario-", "")); }
      else if (["agent", "scenarios"].includes(h)) setTab(h);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const [capsKey, setCapsKey] = useState("default");
  const [play, setPlay] = useState("interactive");
  const [run, setRun] = useState(null);
  const [shown, setShown] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [resetMsg, setResetMsg] = useState("");
  const [liveMsg, setLiveMsg] = useState("");
  const [agentRunActive, setAgentRunActive] = useState(false);
  const [presenter, setPresenter] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [theme, setTheme] = useState(initialTheme);
  const [mode, setMode] = useState("mock"); // /api/info establishes the persisted workspace's mock | real mode
  const [fontStep, setFontStep] = useState(() => { try { const f = localStorage.getItem("mce.font"); return ["S", "M", "L"].includes(f) ? f : "M"; } catch { return "M"; } });
  const timer = useRef(null);

  useEffect(() => { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { applyFontSize(fontStep); try { localStorage.setItem("mce.font", fontStep); } catch { /* not remembered */ } }, [fontStep]);

  // Rule 19: the mode shown is the mode that runs. Switching asks the server (POST /api/mode),
  // reloads the scenario list (the two modes have different scenario sets) and the diagram, and clears the run.
  // A mid-run switch must not pop the full-screen mode modal over the demo the visitor is watching:
  // the switch IS the announcement (the badge + the new scenario list show it), so the lab marks the
  // new mode seen in the same sessionStorage the modal reads — the same thing "Got it" does. The
  // modal still introduces each mode the first time the page opens into it cold.
  const modeOrder = useRef(0);
  const acceptedModeOrder = useRef(0);
  const pageOperation = useRef(0);
  const nextPageOperation = useCallback(() => {
    pageOperation.current += 1;
    setBusy(false);
  }, []);
  const refreshModePage = useCallback((order) => {
    const current = () => order === modeOrder.current;
    if (!current()) return Promise.resolve(false);
    setScenarioId(""); // an old-mode id is never a candidate while the new list is loading
    return Promise.allSettled([getScenarios(), getDiagram()]).then(([s, d]) => {
      // A late read from a losing mode must not independently replace data committed by the
      // newer mode: its badge, scenario selection, diagram and Run target stay consistent.
      if (!current()) return false;
      if (s.status === "fulfilled") { setScenarios(s.value.scenarios); setScenarioId(s.value.scenarios[0]?.id ?? ""); }
      else { setScenarios([]); setError("The scenario list could not be reloaded after the mode switch. Run is unavailable until it succeeds."); }
      if (d.status === "fulfilled") setDiagram(d.value);
      else {
        setDiagram(null);
        setError((message) => [message, "The diagram could not be reloaded after the mode switch."].filter(Boolean).join(" "));
      }
      return true;
    });
  }, []);
  const infoOrder = useRef(0);
  const acceptMode = useCallback((source, order = ++modeOrder.current) => {
    infoOrder.current += 1;
    acceptedModeOrder.current = order;
    nextPageOperation();
    setMode(source); setInfo((current) => ({ ...current, source, mode: source, realAvailable: true }));
    setLiveMsg(""); setRun(null); setShown(0); setError(""); clearTimeout(timer.current);
    return refreshModePage(order);
  }, [refreshModePage, nextPageOperation]);
  const modeChanged = useCallback((source, afterReset = false) => {
    // An accepted ordinary write carries its authoritative source. Only a delayed write which
    // crossed Reset needs a subsequent read: its acknowledgement may postdate Reset's info read.
    // Reset advances modeOrder but is not a newer mode choice. This receipt retains the Reset's
    // slot while ordinary acceptMode allocates another for its authoritative page reload.
    const order = modeOrder.current;
    if (!afterReset) return acceptMode(source);
    return getInfo().then((current) => {
      if (order !== modeOrder.current || !["mock", "real"].includes(current?.source)) return false;
      return acceptMode(current.source, order);
    }, () => false);
  }, [acceptMode]);
  const chooseMode = useCallback((v) => {
    // Re-selecting the displayed mode is a newer ordering choice: the server may have changed
    // behind an unanswered Agent prompt, and that older operation must not reconcile it.
    const order = ++modeOrder.current;
    infoOrder.current += 1;
    try { sessionStorage.setItem("mel-mode-seen-" + v, "1"); } catch { /* the modal may re-show */ }
    postMode(v).then((reply) => {
      if (order === modeOrder.current) return acceptMode(reply.source, order);
      return undefined;
    }, (e) => { if (order === modeOrder.current) setLiveMsg(e.message || LIVE_FALLBACK); });
  }, [mode, acceptMode]);

  const pickTheme = (next) => {
    try { if (next === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch { /* not remembered */ }
    setTheme(next);
  };

  useEffect(() => {
    // Cold-start reads predate every mode change accepted after mount. Neither their data nor
    // their errors can replace page data committed by a newer mode refresh. A failed selection
    // never accepted a newer mode, so the ordinary Mock page must still be allowed to load.
    const initialMode = acceptedModeOrder.current;
    const initialData = () => initialMode === acceptedModeOrder.current;
    getScenarios().then((s) => { if (!initialData()) return; setScenarios(s.scenarios); const wanted = hashScenario(); setScenarioId(s.scenarios.some((x) => x.id === wanted) ? wanted : s.scenarios[0]?.id ?? ""); }).catch((e) => { if (initialData()) setError(e.message); });
    getSpec().then(setSpec).catch(() => {});
    const initialInfoOrder = infoOrder.current;
    getInfo().then((current) => {
      if (initialInfoOrder !== infoOrder.current) return;
      setInfo(current);
      if (current.source === "real" && modeOrder.current === 0) return acceptMode("real", ++modeOrder.current);
      // Mock retains the already-running ordinary cold-start reads. An earlier user choice owns
      // its own page refresh; this cold-start reply may be older, so it updates only the badge.
      setMode("mock");
    }).catch(() => { if (initialInfoOrder === infoOrder.current) setMode("mock"); });
    getDiagram().then((next) => { if (initialData()) setDiagram(next); }).catch((e) => { if (initialData()) setError(e.message); });
    getTalkTrack().then((t) => setTalk(t.talkTrack)).catch(() => {});
    return () => clearTimeout(timer.current);
  }, []);

  // Presenter mode: P toggles, Esc leaves. A key with a modifier is the browser's or the OS's, and a key typed into a field is text.
  useEffect(() => {
    const on = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (e.key === "p" || e.key === "P") setPresenter((v) => !v);
      else if (e.key === "Escape") setPresenter(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const transcript = run?.transcript ?? [];
  const animate = (total, from = 0) => {
    clearTimeout(timer.current); setShown(from);
    const tick = (n) => { if (n >= total) return; timer.current = setTimeout(() => { setShown(n + 1); tick(n + 1); }, 700 / speed); };
    tick(from);
  };
  async function onRun() {
    if (busy || !scenarioId) return;
    const operation = pageOperation.current;
    const current = () => pageOperation.current === operation;
    setBusy(true); setError(""); clearTimeout(timer.current); setShown(0);
    try {
      const r = await startRun({ scenarioId, caps: CAPS[capsKey], ...(play !== "interactive" ? { autopilot: play } : {}) });
      if (!current()) return;
      setRun(r); animate(r.transcript.length);
    } catch (e) { if (current()) { setError(e.message); setRun(null); } }
    finally { if (current()) setBusy(false); }
  }
  async function onRespond(action, content) {
    const before = run.transcript.length;
    const operation = pageOperation.current;
    const current = () => pageOperation.current === operation;
    setBusy(true); setError("");
    try {
      const r = await respond(run.id, action, content);
      if (!current()) return;
      setRun(r); animate(r.transcript.length, Math.min(before, r.transcript.length));
    } catch (e) { if (current()) setError(e.message); }
    finally { if (current()) setBusy(false); }
  }
  // The pinned TopMenu emits Start over from desktop Reset but not from the phone sheet,
  // whose closeSheet wrapper calls onReset without the click event. Observe only that sheet
  // button and supply its missing event. Desktop's original event is never forwarded again.
  useEffect(() => {
    if (tab !== "agent") return undefined;
    const handledResetClick = new WeakSet();
    const onResetClick = (event) => {
      if (handledResetClick.has(event)) { event.preventDefault(); return; }
      handledResetClick.add(event);
      // This authority advances for the original click too, before its asynchronous cancellation
      // completes, so a deliberately held old reconciliation can never replace the same Reset.
      chooseMode(mode);
    };
    const invalidate = () => { modeOrder.current += 1; nextPageOperation(); workspaceReset({ pending: false }); };
    window.addEventListener("lab:reset-click", onResetClick);
    window.addEventListener("lab:top-menu-reset", invalidate);
    const onSheetReset = (event) => {
      if (!event.composedPath().some((node) => node?.dataset?.testid === "sheet-reset")) return;
      if (!document.querySelector('[data-testid="agent-column"]')) return;
      window.dispatchEvent(new CustomEvent("lab:top-menu-reset"));
      // The sheet's App click handles the same click and its order; do not also accept stale
      // failed-Reset reconciliation when a later prompt has already repaired that workspace.
      window.dispatchEvent(new CustomEvent("lab:reset-click", { cancelable: true }));
    };
    // TopMenu intentionally no-ops a same-value press. The lab still lets that explicit choice
    // fence older prompt work and asks the server again; its own handler stays byte-for-byte pinned.
    const onModeConfirm = (event) => {
      const button = event.composedPath().find((node) => ["mode-mock", "mode-real"].includes(node?.dataset?.testid));
      if (button?.getAttribute("aria-pressed") === "true") chooseMode(mode);
    };
    window.addEventListener("click", onModeConfirm, true);
    window.addEventListener("click", onSheetReset);
    return () => { window.removeEventListener("lab:reset-click", onResetClick); window.removeEventListener("lab:top-menu-reset", invalidate); window.removeEventListener("click", onModeConfirm, true); window.removeEventListener("click", onSheetReset); };
  }, [tab, mode, chooseMode, nextPageOperation]);

  // The agent hears TopMenu's reset event and owns cancellation + one workspace reset.
  // Scenarios has no such listener, so this fallback clears it and restores its diagram.
  const onReset = useCallback(async () => {
    if (tab === "agent") return;
    // This native event marker reconciles desktop Reset with its separately bubbling sheet Reset.
    // It is not a timestamp guard: the one click that created the event owns exactly one Start over.
    const resetClick = new Event("lab:reset-click", { cancelable: true });
    window.dispatchEvent(resetClick);
    if (resetClick.defaultPrevented) return;
    modeOrder.current += 1;
    nextPageOperation();
    const settled = workspaceReset();
    clearTimeout(timer.current); setRun(null); setShown(0); setError(""); setResetKey((k) => k + 1);
    try {
      const ok = await resetServer().then(() => true, () => false);
      setResetMsg(ok ? "Reset: your workspace's runs are cleared and the diagram boxes are back in place." : "Reset failed on the server; the page was cleared.");
    } finally {
      settled();
      await getInfo().catch(() => null); // after the barrier, learn the generation a refused Reset left behind
    }
  }, [tab, nextPageOperation]);
  const resetStatus = useCallback(async (message) => {
    setResetMsg(message);
    // A rejected stale Reset did not clear the workspace. Read its current version (and mode)
    // before letting a new prompt reuse the cleared chat. Successful delayed mode writes reconcile
    // at their own acknowledgement; this Reset read alone may precede those server writes.
    const order = modeOrder.current;
    const current = await getInfo().catch(() => null);
    if (order === modeOrder.current && current?.source && current.source !== mode) await acceptMode(current.source);
  }, [acceptMode, mode]);
  const sc = scenarios.find((s) => s.id === scenarioId);
  const groups = [...new Set(scenarios.map((s) => s.group))];
  // The dialog opens once the messages leading to it have been shown, then STAYS (with what the person typed) until it is answered,
  // even while a note about a blocked submit is being revealed.
  const key = dialogKey(run);
  useEffect(() => { if (!key) setOpenKey(null); else if (shown >= transcript.length) setOpenKey(key); }, [key, shown, transcript.length]);
  const waiting = Boolean(key) && (shown >= transcript.length || key === openKey);
  const say = talk ? talk.filter((t) => t.for.includes(sc?.group)) : [];

  return (
    <div className={`app${presenter ? " app--presenter" : ""}`} data-testid="app">
      <ShellBar
        brand={{ mark: "EL", name: "MCP Elicitation LAB" }}
        nav={{ items: [{ id: "agent", label: "Agent run" }, { id: "scenarios", label: "Scenarios" }], current: tab }}
        mode={{ value: mode, onChange: chooseMode, realAvailable: info ? info.realAvailable : null, realHint: info?.realReason || LIVE_FALLBACK }}
        theme={{ value: theme, onChange: pickTheme }}
        fontSize={{ value: fontStep, onChange: setFontStep }}
        present={{ active: presenter, onToggle: () => setPresenter((v) => !v), label: "Presenter (P)" }}
        talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
        help={{ onClick: () => setHelpOpen(true), title: "What this lab is, and what is simulated" }}
        version={LAB_VERSION}
        onReset={onReset}
        shelf={{ headers: () => ({ "x-workspace": workspaceId() }) }}
      />

      <main id="main">
        <h1 className="sr-only">MCP Elicitation LAB: {tab === "agent" ? "Agent run" : "Scenarios"}</h1>
        {liveMsg && <p className="field-error" role="status" data-testid="live-refusal">{liveMsg}</p>}
        <p className="sr-only" role="status" aria-live="polite" data-testid="reset-status">{resetMsg}</p>
        {tab === "scenarios" ? (
          <>
            {!presenter && <p className="intro">An MCP server in the middle of a tool call needs more from the person. It asks the client, in <strong>form</strong> mode or <strong>URL</strong> mode, and the person can accept, decline or cancel. Pick a scenario, change what the client declares, and watch the messages, the dialog and the rules.</p>}

            {info?.gatewayCheck?.available && <PrivilegeCheck />}
            {presenter && say.length > 0 && (
              <aside className="presenter-say" data-testid="presenter-say" aria-label="Talk track for this scenario">
                {say.map((t) => <p key={t.id}><strong>{t.title}.</strong> {t.say}</p>)}
              </aside>
            )}
            <section className="controls" aria-label="Run controls">
              <label>Scenario
                <select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)}>
                  {groups.map((g) => <optgroup key={g} label={g}>{scenarios.filter((s) => s.group === g).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>)}
                </select>
              </label>
              <label>Client declares
                <select value={capsKey} onChange={(e) => setCapsKey(e.target.value)}>{Object.entries(CAP_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </label>
              <label>The person
                <select value={play} onChange={(e) => setPlay(e.target.value)}>
                  <option value="interactive">decides (I choose)</option><option value="accept">accepts (autopilot)</option><option value="decline">declines (autopilot)</option><option value="cancel">cancels (autopilot)</option>
                </select>
              </label>
              <label>Speed
                <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}x</option>)}</select>
              </label>
              {/* ui-pattern: allow P9 Run is the page's one primary action (the gateway card's retry is card chrome) */}
              <button className="primary" aria-disabled={busy || !scenarioId} onClick={onRun}>{busy ? "Running…" : "Run"}</button>
              <button aria-disabled={!run} onClick={() => { if (run) animate(transcript.length); }}>Simulate again</button>
            </section>
            {sc && <p className="muted">{sc.blurb} Spec: {sc.spec.join("; ")}.</p>}
            {error && <p className="field-error" role="alert">{error}</p>}

            <FlowDiagram diagram={diagram} transcript={transcript} shown={shown} resetKey={resetKey} />

            {waiting && <ClientDialog key={key} pending={run.pending} onRespond={onRespond} busy={busy} />}

            {run && (
              <>
                <h2>Messages <span className="status" data-state={run.status}>{STATUS[run.status] ?? run.status}</span></h2>
                <p className="muted">Client declared{run.caps === null ? <>: <code>no elicitation capability</code></> : " these capabilities:"} trace {run.traceId}</p>
                {run.caps !== null && <Json value={{ elicitation: run.caps }} label="Client capabilities" hot={["elicitation", "form", "url"]} />}
                <Transcript transcript={transcript} shown={shown} />
                {run.outcome && shown >= transcript.length && <p className="outcome" role="status" data-testid="outcome"><strong>Outcome:</strong> {run.outcome}</p>}
                {shown >= transcript.length && <Findings findings={run.findings} expected={sc?.expectedFindings} />}
              </>
            )}
            {!presenter && <TalkTrack talk={talk} />}
            {!presenter && <SpecPanel spec={spec} />}
          </>
        ) : (
          <>
            <section className="intro elicitation-intro" aria-labelledby="elicitation-intro-title">
              <h2 id="elicitation-intro-title">How elicitation works</h2>
              <p>An MCP server can pause a tool call to ask you for missing details in <strong>form</strong> mode, or permission to visit its own page in <strong>URL</strong> mode. You can accept, decline or cancel; your answer returns to the server so the same tool call can continue. Choose a prompt below, then answer the request in the Agent chat.</p>
            </section>
            <AgentRunTab key={resetKey} modeChanged={modeChanged} modeOrder={modeOrder} runActive={setAgentRunActive} resetStatus={resetStatus} />
          </>
        )}
      </main>
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={talk ?? []} />
      {/* A run on screen owns the page (2026-12-05): a mid-run Mock|Real switch must not pop the
          full-screen modal over the demo. The mode still switches; the modal explains itself the
          next time the page opens with no run. `suppress` is the shared component's own escape hatch. */}
      <ModeModal mode={mode} lines={{ mock: MOCK_LINE, real: REAL_LINE }} storageKey="mel-mode" suppress={agentRunActive} />
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} sections={HELP_SECTIONS} docsUrl="https://github.com/curtismu7/mcp-elicitation-LAB#readme" />

    </div>
  );
}
