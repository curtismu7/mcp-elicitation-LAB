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
import VerifyMark from "./components/VerifyMark.jsx";
import { applyFontSize } from "./top-menu/TopMenu.jsx";
import ShellBar from "./top-menu/ShellBar.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import ModeModal from "./mode-modal/ModeModal.jsx";
import AgentRunTab from "./AgentRunTab.jsx";
import HelpDialog from "./help-dialog/HelpDialog.jsx";
import { HELP_SECTIONS } from "./helpContent";
import { workspaceId } from "./workspace.js";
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
  const resetRequest = useRef(null);
  const [resetPending, setResetPending] = useState(false);
  const [resetMsg, setResetMsg] = useState("");
  const [resetFailed, setResetFailed] = useState(false);
  const [liveMsg, setLiveMsg] = useState("");
  const [agentRunActive, setAgentRunActive] = useState(false);
  const [presenter, setPresenter] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [theme, setTheme] = useState(initialTheme);
  const [mode, setMode] = useState("mock"); // the workspace's mode: mock | real (server is the source of truth)
  const [fontStep, setFontStep] = useState(() => { try { const f = localStorage.getItem("mce.font"); return ["S", "M", "L"].includes(f) ? f : "M"; } catch { return "M"; } });
  const timer = useRef(null);
  const scenarioGeneration = useRef(0);

  useEffect(() => { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { applyFontSize(fontStep); try { localStorage.setItem("mce.font", fontStep); } catch { /* not remembered */ } }, [fontStep]);

  // Rule 19: the mode shown is the mode that runs. Switching asks the server (POST /api/mode),
  // reloads the scenario list (the two modes have different scenario sets) and the diagram, and clears the run.
  // A mid-run switch must not pop the full-screen mode modal over the demo the visitor is watching:
  // the switch IS the announcement (the badge + the new scenario list show it), so the lab marks the
  // new mode seen in the same sessionStorage the modal reads — the same thing "Got it" does. The
  // modal still introduces each mode the first time the page opens into it cold.
  const refreshModePage = useCallback((requestedGeneration) => {
    if (scenarioGeneration.current !== requestedGeneration) return Promise.resolve(false);
    setScenarioId(""); // an old-mode id is never a candidate while the new list is loading
    return Promise.allSettled([getScenarios(), getDiagram()]).then(([s, d]) => {
      if (scenarioGeneration.current !== requestedGeneration) return false;
      if (s.status === "fulfilled") { setScenarios(s.value.scenarios); setScenarioId(s.value.scenarios[0]?.id ?? ""); }
      else { setScenarios([]); setError("The scenario list could not be reloaded after the mode switch. Run is unavailable until it succeeds."); }
      if (d.status === "fulfilled") setDiagram(d.value); else { setDiagram(null); setError("The diagram could not be reloaded after the mode switch."); }
      return true;
    });
  }, []);
  const acceptMode = useCallback((source) => {
    // Reset preserves the server's selected mode. A successful late reply must therefore
    // reconcile this page to it, while the cancelled Agent prompt stays discarded.
    const requestedGeneration = scenarioGeneration.current;
    setMode(source); setInfo((current) => ({ ...current, source, mode: source, realAvailable: true }));
    setLiveMsg(""); setRun(null); setShown(0); setError(""); clearTimeout(timer.current);
    return refreshModePage(requestedGeneration);
  }, [refreshModePage]);
  const chooseMode = useCallback((v) => {
    if (v === mode) return;
    try { sessionStorage.setItem("mel-mode-seen-" + v, "1"); } catch { /* the modal may re-show */ }
    postMode(v).then(() => acceptMode(v), (e) => setLiveMsg(e.message || LIVE_FALLBACK));
  }, [mode, acceptMode]);

  const pickTheme = (next) => {
    try { if (next === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch { /* not remembered */ }
    setTheme(next);
  };

  useEffect(() => {
    getScenarios().then((s) => { setScenarios(s.scenarios); const wanted = hashScenario(); setScenarioId(s.scenarios.some((x) => x.id === wanted) ? wanted : s.scenarios[0]?.id ?? ""); }).catch((e) => setError(e.message));
    getSpec().then(setSpec).catch(() => {});
    getInfo().then(setInfo).catch(() => {});
    getDiagram().then(setDiagram).catch((e) => setError(e.message));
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
    if (busy || resetPending || !scenarioId) return;
    const requestedGeneration = scenarioGeneration.current;
    setBusy(true); setError(""); clearTimeout(timer.current); setShown(0);
    try {
      const r = await startRun({ scenarioId, caps: CAPS[capsKey], ...(play !== "interactive" ? { autopilot: play } : {}) });
      if (scenarioGeneration.current !== requestedGeneration) return;
      setRun(r); animate(r.transcript.length);
    } catch (e) {
      if (scenarioGeneration.current !== requestedGeneration) return;
      setError(e.message); setRun(null);
    } finally {
      if (scenarioGeneration.current === requestedGeneration) setBusy(false);
    }
  }
  async function onRespond(action, content) {
    const requestedGeneration = scenarioGeneration.current;
    const before = run.transcript.length;
    setBusy(true); setError("");
    try {
      const r = await respond(run.id, action, content);
      if (scenarioGeneration.current !== requestedGeneration) return;
      setRun(r); animate(r.transcript.length, Math.min(before, r.transcript.length));
    } catch (e) {
      if (scenarioGeneration.current !== requestedGeneration) return;
      setError(e.message);
    } finally {
      if (scenarioGeneration.current === requestedGeneration) setBusy(false);
    }
  }
  // Reset: one path clears the agent, server and Scenarios page; the shared bridge repeats the local clear only.
  const onReset = useCallback(async () => {
    scenarioGeneration.current += 1;
    clearTimeout(timer.current); setRun(null); setShown(0); setBusy(false); setError(""); setResetKey((k) => k + 1);
    // Publish the request before TopMenu dispatches Start over, so the bridge and App share one call.
    // Outcome handling stays separate so AgentRunTab receives the original error message.
    const request = resetRequest.current || resetServer();
    resetRequest.current = request;
    setResetPending(true);
    const ok = await request.then(() => true, () => false);
    if (resetRequest.current === request) {
      resetRequest.current = null;
      setResetPending(false);
      setResetFailed(!ok);
      setResetMsg(ok ? "Reset: your workspace's runs are cleared and the diagram boxes are back in place." : "Reset failed on the server; the page was cleared.");
    }
  }, []);
  const sc = scenarios.find((s) => s.id === scenarioId);
  const groups = [...new Set(scenarios.map((s) => s.group))];
  // The dialog opens once the messages leading to it have been shown, then STAYS (with what the person typed) until it is answered,
  // even while a note about a blocked submit is being revealed.
  const key = dialogKey(run);
  useEffect(() => { if (!key) setOpenKey(null); else if (shown >= transcript.length) setOpenKey(key); }, [key, shown, transcript.length]);
  const waiting = Boolean(key) && (shown >= transcript.length || key === openKey);
  const say = talk ? talk.filter((t) => t.for.includes(sc?.group)) : [];

  const shellBar = {
    brand: { mark: "EL", name: "MCP Elicitation LAB" },
    nav: { items: [{ id: "agent", label: "Agent run" }, { id: "scenarios", label: "Scenarios" }], current: tab, onSelect: setTab },
    mode: { value: mode, onChange: chooseMode, realAvailable: info ? info.realAvailable : null, realHint: info?.realReason || LIVE_FALLBACK },
    theme: { value: theme, onChange: pickTheme },
    fontSize: { value: fontStep, onChange: setFontStep },
    present: { active: presenter, onToggle: () => setPresenter((v) => !v), label: "Presenter (P)" },
    talkTrack: { active: talkOpen, onToggle: () => setTalkOpen((v) => !v) },
    help: { onClick: () => setHelpOpen(true), title: "What this lab is, and what is simulated" },
    version: LAB_VERSION,
    onReset: () => { if (!resetPending) onReset(); },
    extra: {
      node: <>
        <ShelfLink headers={() => ({ "x-workspace": workspaceId() })} />
        <VerifyMark id="mcp-elicitation-lab" headers={() => ({ "x-workspace": workspaceId() })} />
      </>,
      sheet: <>
        <ShelfLink headers={() => ({ "x-workspace": workspaceId() })} />
        <VerifyMark id="mcp-elicitation-lab" headers={() => ({ "x-workspace": workspaceId() })} />
      </>,
    },
  };
  return (
    <div className={`app${presenter ? " app--presenter" : ""}`} data-testid="app">
      {tab !== "scenarios" && <AgentRunTab resetKey={resetKey} modeChanged={acceptMode} runActive={setAgentRunActive} shellBar={shellBar} resetRequestRef={resetRequest} />}
      {tab === "scenarios" && <>
      <ShellBar {...shellBar} extra={shellBar.extra.node} />
      <main id="main">
        <h1 className="sr-only">MCP Elicitation LAB: Scenarios</h1>
        {liveMsg && <p className="field-error" role="status" data-testid="live-refusal">{liveMsg}</p>}
        {resetMsg && (resetFailed
          ? <p className="field-error" role="alert" data-testid="reset-scenarios-error">{resetMsg}</p>
          : <p role="status" data-testid="reset-scenarios-status">{resetMsg}</p>)}
        {(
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
              <button className="primary" aria-disabled={busy || resetPending || !scenarioId} onClick={onRun}>{busy ? "Running…" : "Run"}</button>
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
        )}
      </main>
      </>}
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={talk ?? []} />
      {/* A run on screen owns the page (2026-12-05): a mid-run Mock|Real switch must not pop the
          full-screen modal over the demo. The mode still switches; the modal explains itself the
          next time the page opens with no run. `suppress` is the shared component's own escape hatch. */}
      <ModeModal mode={mode} lines={{ mock: MOCK_LINE, real: REAL_LINE }} storageKey="mel-mode" suppress={agentRunActive} />
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} sections={HELP_SECTIONS} docsUrl="https://github.com/curtismu7/mcp-elicitation-LAB#readme" />

    </div>
  );
}
