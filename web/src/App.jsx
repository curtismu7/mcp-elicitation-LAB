import { useCallback, useEffect, useRef, useState } from "react";
import FlowDiagram from "./FlowDiagram.jsx";
import ClientDialog from "./ClientDialog.jsx";
import Transcript from "./Transcript.jsx";
import Findings from "./Findings.jsx";
import SpecPanel from "./SpecPanel.jsx";
import TalkTrack from "./TalkTrack.jsx";
import Json from "./components/JsonPane.jsx";
import { getDiagram, getInfo, getScenarios, getSpec, getTalkTrack, postMode, resetServer, respond, startRun } from "./api.js";
import ShelfLink from "./components/ShelfLink.jsx";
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
const THEME_KEY = "mce.theme";
function initialTheme() { try { const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") return t; } catch { /* blocked */ } return "auto"; }
const LIVE_FALLBACK = "Live mode is not available in this lab. It stays on Mock.";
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
    if (/^scenario-[a-z0-9-]{1,40}$/.test(h)) return "scenarios";
    return ["agent", "scenarios"].includes(h) ? h : "agent";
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
  const resetRequest = useRef(null);
  const [resetPending, setResetPending] = useState(false);
  const [resetMsg, setResetMsg] = useState("");
  const [resetFailed, setResetFailed] = useState(false);
  const [liveMsg, setLiveMsg] = useState("");
  const [agentRunActive, setAgentRunActive] = useState(false);
  const initialModeReconciled = useRef(false);
  const [presenter, setPresenter] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [theme, setTheme] = useState(initialTheme);
  const [mode, setMode] = useState("mock");
  const [fontStep, setFontStep] = useState(() => { try { const f = localStorage.getItem("mce.font"); return ["S", "M", "L"].includes(f) ? f : "M"; } catch { return "M"; } });
  const timer = useRef(null);
  const modeOrder = useRef(0);
  const acceptedModeOrder = useRef(0);
  const pageOperation = useRef(0);
  const infoOrder = useRef(0);

  useEffect(() => { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { applyFontSize(fontStep); try { localStorage.setItem("mce.font", fontStep); } catch { /* not remembered */ } }, [fontStep]);
  const nextPageOperation = useCallback(() => { pageOperation.current += 1; setBusy(false); }, []);
  const refreshModePage = useCallback((order) => {
    const current = () => order === modeOrder.current;
    if (!current()) return Promise.resolve(false);
    setScenarioId("");
    return Promise.allSettled([getScenarios(), getDiagram()]).then(([s, d]) => {
      if (!current()) return false;
      if (s.status === "fulfilled") { setScenarios(s.value.scenarios); setScenarioId(s.value.scenarios[0]?.id ?? ""); }
      else { setScenarios([]); setError("The scenario list could not be reloaded after the mode switch. Run is unavailable until it succeeds."); }
      if (d.status === "fulfilled") setDiagram(d.value);
      else { setDiagram(null); setError((message) => [message, "The diagram could not be reloaded after the mode switch."].filter(Boolean).join(" ")); }
      return true;
    });
  }, []);
  const acceptMode = useCallback((source, order = ++modeOrder.current) => {
    infoOrder.current += 1; acceptedModeOrder.current = order;
    // Startup reconciliation is not a visitor's mode change: the Agent must still restore its
    // newest recorded run while the parent reloads the Real page. Later choices and Reset fence it.
    if (!initialModeReconciled.current) initialModeReconciled.current = true;
    else { modeOrder.current = order; nextPageOperation(); }
    setMode(source); setInfo((current) => ({ ...current, source, mode: source, realAvailable: true }));
    setLiveMsg(""); setRun(null); setShown(0); setError(""); clearTimeout(timer.current);
    return refreshModePage(order);
  }, [refreshModePage, nextPageOperation]);
  const modeChanged = useCallback((source, afterReset = false) => {
    const order = modeOrder.current;
    if (!afterReset) return acceptMode(source);
    return getInfo().then((current) => {
      if (order !== modeOrder.current || !["mock", "real"].includes(current?.source)) return false;
      return acceptMode(current.source, order);
    }, () => false);
  }, [acceptMode]);
  const chooseMode = useCallback((v) => {
    const order = ++modeOrder.current; infoOrder.current += 1;
    try { sessionStorage.setItem("mel-mode-seen-" + v, "1"); } catch { /* the modal may re-show */ }
    postMode(v).then((reply) => {
      // Reset invalidates dependent work, not a successful server-mode commit itself. Reconcile the
      // current page to that acknowledged source under the current order, so no pre-Reset reload can
      // publish its scenario or diagram results after this one.
      const currentOrder = modeOrder.current;
      const acceptedOrder = acceptedModeOrder.current;
      if (order > acceptedOrder || (currentOrder > order && currentOrder === acceptedOrder)) return acceptMode(reply.source, currentOrder);
      return undefined;
    }, (e) => { if (order === modeOrder.current) setLiveMsg(e.message || LIVE_FALLBACK); });
  }, [acceptMode]);
  const pickTheme = (next) => { try { if (next === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch { /* not remembered */ } setTheme(next); };

  useEffect(() => {
    const initialMode = acceptedModeOrder.current;
    const initialData = () => initialMode === acceptedModeOrder.current;
    getScenarios().then((s) => { if (!initialData()) return; setScenarios(s.scenarios); const wanted = hashScenario(); setScenarioId(s.scenarios.some((x) => x.id === wanted) ? wanted : s.scenarios[0]?.id ?? ""); }).catch((e) => { if (initialData()) setError(e.message); });
    getSpec().then(setSpec).catch(() => {});
    const initialInfoOrder = infoOrder.current;
    getInfo().then((current) => {
      if (initialInfoOrder !== infoOrder.current) return;
      setInfo(current);
      if (current.source === "real" && modeOrder.current === 0) return acceptMode("real", modeOrder.current);
      initialModeReconciled.current = true;
      setMode("mock");
    }).catch(() => { if (initialInfoOrder === infoOrder.current) { initialModeReconciled.current = true; setMode("mock"); } });
    getDiagram().then((next) => { if (initialData()) setDiagram(next); }).catch((e) => { if (initialData()) setError(e.message); });
    getTalkTrack().then((t) => setTalk(t.talkTrack)).catch(() => {});
    return () => clearTimeout(timer.current);
  }, []);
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
  const animate = (total, from = 0) => { clearTimeout(timer.current); setShown(from); const tick = (n) => { if (n >= total) return; timer.current = setTimeout(() => { setShown(n + 1); tick(n + 1); }, 700 / speed); }; tick(from); };
  async function onRun() {
    if (busy || resetPending || !scenarioId) return;
    const operation = pageOperation.current; const current = () => pageOperation.current === operation;
    setBusy(true); setError(""); clearTimeout(timer.current); setShown(0);
    try { const r = await startRun({ scenarioId, caps: CAPS[capsKey], ...(play !== "interactive" ? { autopilot: play } : {}) }); if (!current()) return; setRun(r); animate(r.transcript.length); }
    catch (e) { if (current()) { setError(e.message); setRun(null); } }
    finally { if (current()) setBusy(false); }
  }
  async function onRespond(action, content) {
    const operation = pageOperation.current; const current = () => pageOperation.current === operation;
    const before = run.transcript.length;
    setBusy(true); setError("");
    try { const r = await respond(run.id, action, content); if (!current()) return; setRun(r); animate(r.transcript.length, Math.min(before, r.transcript.length)); }
    catch (e) { if (current()) setError(e.message); }
    finally { if (current()) setBusy(false); }
  }
  // Agent Run consumes the kit Reset event asynchronously so it can deny a hold first.
  // Returning false tells canonical TopMenu not to delegate that route back to App: AgentRunTab
  // alone issues one resetServer request after its denial, rather than App clearing first.
  const onReset = useCallback(async () => {
    if (tab === "agent") return false;
    modeOrder.current += 1; nextPageOperation();
    const request = resetRequest.current || resetServer();
    resetRequest.current = request; setResetPending(true);
    clearTimeout(timer.current); setRun(null); setShown(0); setError(""); setResetKey((k) => k + 1);
    const settled = workspaceReset();
    try {
      const ok = await request.then(() => true, () => false);
      if (resetRequest.current === request) {
        // The network Reset has settled: reconciliation and the next write may proceed. Holding
        // this outer barrier through getInfo deadlocks the read behind the Reset it reports.
        settled();
        setResetFailed(!ok);
        setResetMsg(ok ? "Reset: your workspace's runs are cleared and the diagram boxes are back in place." : "Reset failed on the server; the page was cleared.");
        const order = modeOrder.current;
        const current = ok ? await getInfo().catch(() => null) : null;
        if (order === modeOrder.current && current?.source && current.source !== mode) await acceptMode(current.source, order);
      }
    } finally { if (resetRequest.current === request) { resetRequest.current = null; setResetPending(false); } settled(); }
  }, [tab, nextPageOperation, acceptMode, mode]);
  const resetStatus = useCallback(async (message) => {
    setResetMsg(message); setResetFailed(!message.startsWith("Started over"));
    const order = modeOrder.current;
    const current = await getInfo().catch(() => null);
    if (order === modeOrder.current && current?.source && current.source !== mode) await acceptMode(current.source);
  }, [acceptMode, mode]);

  const sc = scenarios.find((s) => s.id === scenarioId);
  const groups = [...new Set(scenarios.map((s) => s.group))];
  const key = dialogKey(run);
  useEffect(() => { if (!key) setOpenKey(null); else if (shown >= transcript.length) setOpenKey(key); }, [key, shown, transcript.length]);
  const waiting = Boolean(key) && (shown >= transcript.length || key === openKey);
  const say = talk ? talk.filter((t) => t.for.includes(sc?.group)) : [];
  const shelfExtra = <ShelfLink headers={() => ({ "x-workspace": workspaceId() })} />;
  // Scenarios retains Main's own ShelfLink; Agent + Console uses ShellBar's shelf catalogue prop.
  const shellBar = {
    brand: { mark: "EL", name: "MCP Elicitation LAB", logo: { src: "./branding/ping-identity.svg", alt: "Ping Identity" } },
    nav: { items: [{ id: "agent", label: "Agent run" }, { id: "scenarios", label: "Scenarios" }], current: tab, onSelect: setTab },
    mode: { value: mode, onChange: chooseMode, realAvailable: info ? info.realAvailable : null, realHint: info?.realReason || LIVE_FALLBACK },
    theme: { value: theme, onChange: pickTheme }, fontSize: { value: fontStep, onChange: setFontStep },
    present: { active: presenter, onToggle: () => setPresenter((v) => !v), label: "Presenter (P)" },
    talkTrack: { active: talkOpen, onToggle: () => setTalkOpen((v) => !v) },
    help: { onClick: () => setHelpOpen(true), title: "What this lab is, and what is simulated" }, version: LAB_VERSION,
    onReset: () => resetPending ? undefined : onReset(),
    shelf: { headers: () => ({ "x-workspace": workspaceId() }) },
  };

  return <div className={`app${presenter ? " app--presenter" : ""}`} data-testid="app">
    {tab !== "scenarios" && resetMsg && <p className="sr-only" role={resetFailed ? "alert" : "status"} data-testid="reset-status">{resetMsg}</p>}
    {tab !== "scenarios" && <AgentRunTab resetKey={resetKey} modeChanged={modeChanged} modeOrder={modeOrder} runActive={setAgentRunActive} resetStatus={resetStatus} shellBar={shellBar} resetRequestRef={resetRequest} />}
    {tab === "scenarios" && <>
      <ShellBar {...shellBar} extra={shelfExtra} />
      <main id="main">
        <h1 className="sr-only">MCP Elicitation LAB: Scenarios</h1>
        {liveMsg && <p className="field-error" role="status" data-testid="live-refusal">{liveMsg}</p>}
        {resetMsg && (resetFailed ? <p className="field-error" role="alert" data-testid="reset-scenarios-error">{resetMsg}</p> : <p role="status" data-testid="reset-scenarios-status">{resetMsg}</p>)}
        {!presenter && <p className="intro">An MCP server in the middle of a tool call needs more from the person. It asks the client, in <strong>form</strong> mode or <strong>URL</strong> mode, and the person can accept, decline or cancel. Pick a scenario, change what the client declares, and watch the messages, the dialog and the rules.</p>}
        {info?.gatewayCheck?.available && <PrivilegeCheck />}
        {presenter && say.length > 0 && <aside className="presenter-say" data-testid="presenter-say" aria-label="Talk track for this scenario">{say.map((t) => <p key={t.id}><strong>{t.title}.</strong> {t.say}</p>)}</aside>}
        <section className="controls" aria-label="Run controls">
          <label>Scenario<select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)}>{groups.map((g) => <optgroup key={g} label={g}>{scenarios.filter((s) => s.group === g).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>)}</select></label>
          <label>Client declares<select value={capsKey} onChange={(e) => setCapsKey(e.target.value)}>{Object.entries(CAP_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>The person<select value={play} onChange={(e) => setPlay(e.target.value)}><option value="interactive">decides (I choose)</option><option value="accept">accepts (autopilot)</option><option value="decline">declines (autopilot)</option><option value="cancel">cancels (autopilot)</option></select></label>
          <label>Speed<select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}x</option>)}</select></label>
          <button className="primary" aria-disabled={busy || resetPending || !scenarioId} onClick={onRun}>{busy ? "Running…" : "Run"}</button>
          <button aria-disabled={!run} onClick={() => { if (run) animate(transcript.length); }}>Simulate again</button>
        </section>
        {sc && <p className="muted">{sc.blurb} Spec: {sc.spec.join("; ")}.</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <FlowDiagram diagram={diagram} transcript={transcript} shown={shown} resetKey={resetKey} />
        {waiting && <ClientDialog key={key} pending={run.pending} onRespond={onRespond} busy={busy} />}
        {run && <><h2>Messages <span className="status" data-state={run.status}>{STATUS[run.status] ?? run.status}</span></h2>
          <p className="muted">Client declared{run.caps === null ? <>: <code>no elicitation capability</code></> : " these capabilities:"} trace {run.traceId}</p>
          {run.caps !== null && <Json value={{ elicitation: run.caps }} label="Client capabilities" hot={["elicitation", "form", "url"]} />}
          <Transcript transcript={transcript} shown={shown} />
          {run.outcome && shown >= transcript.length && <p className="outcome" role="status" data-testid="outcome"><strong>Outcome:</strong> {run.outcome}</p>}
          {shown >= transcript.length && <Findings findings={run.findings} expected={sc?.expectedFindings} />}</>}
        {!presenter && <TalkTrack talk={talk} />}
        {!presenter && <SpecPanel spec={spec} />}
      </main>
    </>}
    <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={talk ?? []} />
    <ModeModal mode={mode} lines={{ mock: MOCK_LINE, real: REAL_LINE }} storageKey="mel-mode" suppress={agentRunActive} />
    <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} sections={HELP_SECTIONS} docsUrl="https://github.com/curtismu7/mcp-elicitation-LAB#readme" />
  </div>;
}
