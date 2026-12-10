// Chat-first conversion (docs/specs/2026-12-05-chat-first-conversion.md): criterion-21 tests,
// written first. The chat opens as the landing view over the real SDK wire; the 19 teaching
// scenarios stay on the Scenarios tab. The person answers the real elicitation inside the chat.
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import App from "../App.jsx";
import AgentRunTab, { promptOf, caseFor, hopsOf, outcomeOf, replyOf, denyHeldRun } from "../AgentRunTab.jsx";
import * as api from "../api.js";
import ActorCard from "../evidence/ActorCard.jsx";
import SequenceView from "../evidence/SequenceView.jsx";
import { AIRLINE } from "../brand/airlineBrand.js";
import { forgetWorkspace } from "../workspace.js";
import { postMode, resetServer, startRun } from "../api.js";
import { runToJson } from "../agent-run/runFile.js";
import { ConsumerViewContext } from "../agent-run/consumerView.js";

vi.mock("../api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, postMode: vi.fn(async (source) => ({ source, realAvailable: true })), resetServer: vi.fn(async () => ({ reset: true })) };
});
vi.mock("../agent-run/useRevealedHops.js", () => ({ default: ({ hops }) => ({
  shown: hops, revealed: hops.length, total: hops.length, playing: false, done: hops.length > 0,
  held: false, last: hops.at(-1) ?? null, toggle: vi.fn(), replay: vi.fn(), skip: vi.fn(),
  stepBack: vi.fn(), stepForward: vi.fn(), speed: 0, setSpeed: vi.fn(),
}) }));

const REAL_SCEN = [
  { id: "form-accept-real", group: "Form mode", title: "Real wire: form, the person accepts", blurb: "b", tool: "t", autopilot: "accept", spec: [], expectedFindings: [] },
];
const INFO = { mode: "mock", source: "mock", realAvailable: true, realReason: null, real: { kind: "in-process SDK wire", scenarios: [] }, modes: ["mock", "real"], live: { available: false, reason: "x" }, simulated: true, gatewayCheck: { available: false, reason: "owner-gated" } };
const DIAGRAM = { schema: "diagram-studio/1", id: "elicitation-actors", title: "t", lede: "l", mode: "mock", groups: {}, nodes: [], edges: [] };
const SPEC = { protocol: "2025-11-25", pages: [], notRead: [], draftDifferences: [], findings: {} };
const TALK = [];
const SCEN_MOCK = [
  { id: "form-accept", group: "Form mode", title: "Form: the person accepts", blurb: "b", tool: "t", autopilot: "accept", spec: [], expectedFindings: [] },
];

// A parked real run: the run started, the real elicitation/create arrived, the person must answer.
const PARKED = (id = "r1") => ({
  id, scenarioId: "form-accept-real", status: "awaiting_user", user: "alice", source: "real", api_key: "redact-me", access_token: "redact-me",
  traceId: "a".repeat(32), startedAt: new Date().toISOString(), findings: [], flags: {},
  caps: { form: {}, url: {} },
  pending: { kind: "form", mode: "form", server: { name: "Example Concierge MCP (real SDK)", version: "0.1.0" }, message: "A few details to book PGA101.", buttons: ["accept", "decline", "cancel"], errors: null,
    fields: [{ name: "travelers", label: "Travelers", kind: "number", required: true, default: 2, min: 1, max: 12, description: null, options: null, format: null }],
    requestedSchema: { type: "object", properties: { travelers: { type: "integer", title: "Travelers" } }, required: ["travelers"] },
    compliance: [{ level: "MUST", text: "Shows which server is asking." }] },
  transcript: [
    { n: 1, dir: "client→server", kind: "request", method: "initialize", json: { id: 0, method: "initialize" }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
    { n: 2, dir: "server→client", kind: "response", json: { id: 0, result: { protocolVersion: "2025-11-25" } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
    { n: 3, dir: "client→server", kind: "notification", method: "notifications/initialized", json: { method: "notifications/initialized" }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
    { n: 4, dir: "client→server", kind: "request", method: "tools/call", json: { id: 1, method: "tools/call", params: {} }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
    { n: 5, dir: "server→client", kind: "request", method: "elicitation/create", json: { id: 99, method: "elicitation/create", params: { mode: "form", message: "A few details" } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
    { n: 6, dir: "person", kind: "ui", json: { action: "accept" } },
  ],
  outcome: null,
});
const DONE = (id = "r2") => {
  const p = PARKED(id);
  return { ...p, id, status: "done", pending: null,
    transcript: [...p.transcript,
      { n: 7, dir: "client→server", kind: "response", json: { id: 99, result: { action: "accept", content: { travelers: 4 } } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
      { n: 8, dir: "server→client", kind: "response", json: { id: 1, result: { content: [{ type: "text", text: "Booked 4 traveler(s) on PGA101." }] } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" }],
    outcome: "Booked 4 traveler(s) on PGA101. Real SDK wire." };
};

let queue = [];
let calls = [];
function mockApi() {
  calls = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    const clean = String(url).split("?")[0];
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: clean, body, method: init?.method ?? "GET", headers: init?.headers ?? {} });
    if (clean === "/api/info") return ok({ ...INFO, source: queue.infoSource ?? body?.source ?? "mock", mode: queue.infoSource ?? body?.source ?? "mock" });
    if (clean === "/api/scenarios") return ok({ scenarios: queue.scenarios ?? (queue.infoSource === "real" ? REAL_SCEN : SCEN_MOCK), mode: queue.infoSource ?? "mock" });
    if (clean === "/api/spec") return ok(SPEC);
    if (clean === "/api/talk-track") return ok({ talkTrack: TALK });
    if (clean === "/api/diagram") return ok(DIAGRAM);
    if (clean === "/api/shelf") return ok({ shelfUrl: null });
    if (clean === "/api/mode") return ok({ source: body?.source ?? "mock", realAvailable: true });
    if (clean === "/api/runs" && init?.method === "GET") return ok({ runs: queue.list ?? [] });
    if (clean === "/api/runs") {
      const r = queue.runs?.shift();
      if (r instanceof Error) return { ok: false, status: 503, json: async () => ({ message: r.message }) };
      return r ? ok(r) : ok(DONE());
    }
    if (clean.startsWith("/api/runs/") && init?.method === "GET") {
      const r = queue.getRun?.shift();
      return r ? ok(r) : { ok: false, status: 404, json: async () => ({ error: "not_found" }) };
    }
    if (clean.startsWith("/api/runs/") && clean.endsWith("/respond")) {
      const r = queue.respond?.shift();
      if (r instanceof Error) return { ok: false, status: 503, json: async () => ({ message: r.message }) };
      return r ? ok(r) : ok(DONE());
    }
    return ok({});
  });
  // The App-level reset mock still responds like the server; route it through this recorded
  // transport too, so the regression distinguishes cancellation from the single workspace reset.
  resetServer.mockImplementation(async () => {
    const response = await globalThis.fetch("/api/reset", { method: "POST", body: "{}" });
    if (!response.ok) throw new Error("reset failed");
    return response.json();
  });
  return calls;
}
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
// The adapter alone preserves the legacy Details surface; ConsoleViews supplies this context in App.
const Details = ({ children }) => <ConsumerViewContext.Provider value={{ view: "details", consumer: false, skin: "details" }}>{children}</ConsumerViewContext.Provider>;
// Canonical TopMenu ignores a press on its selected mode. The pending-reload test below retains
// the actual Real -> Mock click; older explicit-choice adapter races use a confirmed newer order.
const ok = (body, generation = 0) => ({ ok: true, status: 200, headers: new Headers({ "x-workspace-generation": String(generation) }), clone() { return this; }, json: async () => body });
const ready = () => waitFor(() => expect(screen.getByTestId("composer-input")).toBeInTheDocument());
const readyDetails = async () => {
  await ready();
  const button = screen.queryByRole("button", { name: "Show details" });
  if (button) fireEvent.click(button);
  await waitFor(() => expect(screen.getByTestId("agent-details")).toBeInTheDocument());
};
const type = async (text) => {
  const box = screen.getByTestId("composer-input");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest("form") ?? box);
};

afterEach(cleanup);
beforeEach(() => {
  cleanup(); queue = {};
  forgetWorkspace();
  postMode.mockReset();
  postMode.mockImplementation(async (source) => ({ source, realAvailable: true }));
  resetServer.mockReset();
  resetServer.mockImplementation(async () => ({ reset: true }));
  window.location.hash = "#agent";
  try { sessionStorage.clear(); sessionStorage.setItem("agentRun.console:mcp-elicitation-lab", JSON.stringify("details")); } catch { /* n/a */ }
});

describe("chat-first: the agent is the landing view (criterion 21)", () => {
  it("criterion 1: empty hash opens Agent Console; Scenarios keeps the teaching page; #scenario-* lands on Scenarios", async () => {
    queue.scenarios = SCEN_MOCK;
    mockApi();
    window.location.hash = "";
    sessionStorage.removeItem("agentRun.console:mcp-elicitation-lab");
    render(<App />);
    expect(await screen.findByTestId("console-view")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toBeInTheDocument());
    expect(screen.getByTestId("shell-bar")).toHaveClass("shell-bar--std");
    // The supported horizontal Ping Identity logo replaces the visible lab-name text in both views.
    expect(screen.getByTestId("shell-brand").querySelector("img")).toHaveAttribute("alt", "Ping Identity");
    expect(screen.getByTestId("nav-agent")).toHaveAttribute("aria-current", "page");
    expect(screen.getByTestId("nav-scenarios")).toHaveAttribute("href", "#scenarios");
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    window.location.hash = "#scenario-form-accept";
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept"));
    expect(screen.queryByTestId("composer-input")).toBeNull(); // the scenarios page has no chat composer
  });

  it("criterion 2: greeting, multiline composer, no Run button, and the picker fills an editable draft", async () => {
    mockApi();
    render(<App />);
    await readyDetails();
    expect(screen.getAllByText(/passenger-chat-agent/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(new RegExp(AIRLINE.name)).length).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent("AirGuard");
    expect(screen.getByTestId("composer-send")).toBeInTheDocument();
    expect(screen.getByTestId("composer-input").tagName).toBe("TEXTAREA");
    for (const view of ["sequence", "reel", "topology", "tokens", "flow"]) expect(screen.getByTestId(`evtab-${view}`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^run\b/i })).toBeNull();
    expect(screen.getByTestId("prompt-suggestions")).toBeInTheDocument();
    const select = screen.getByRole("combobox", { name: "All prompts" });
    expect(screen.getAllByRole("combobox", { name: "All prompts" })).toHaveLength(1);
    for (const words of ["Show my trip", "Store my API key", "Replay that credential an hour later", "Ask me for my password in a form", "Ask for URL mode with a form-only client"]) {
      expect(screen.getByRole("option", { name: words })).toBeInTheDocument();
      // Preset-button behavior is exercised separately in the Console integration suite.
    }
    queue.runs = [DONE()];
    mockApi();
    fireEvent.change(select, { target: { value: "form-accept-real" } });
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("Show my trip"));
    expect(screen.getByTestId("composer-input")).toHaveFocus();
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(calls.filter((c) => c.url === "/api/runs" && c.method === "POST")).toHaveLength(0);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Show my trip please" } }); // still an editable draft
    expect(screen.getByTestId("composer-input")).toHaveValue("Show my trip please");
    expect(calls.filter((c) => c.url === "/api/runs" && c.method === "POST")).toHaveLength(0);
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(screen.getByTestId("turn")).toHaveTextContent("Show my trip"));
    // The controlled draft retains the submitted text for review; Reset deliberately clears it.
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("Show my trip please"));
    expect(screen.getByTestId("prompt-suggestions")).toBeInTheDocument();
    for (const words of ["Show my trip", "Store my API key", "Replay that credential an hour later", "Ask me for my password in a form", "Ask for URL mode with a form-only client"]) {
      expect(screen.getByRole("option", { name: words })).toBeInTheDocument();
      // Preset-button behavior is exercised separately in the Console integration suite.
    }
  });

  it("every dropdown prompt resolves to one advertised real scenario", () => {
    for (const id of ["form-accept-real", "url-create-real", "bad-leaky-url-real", "bad-password-real", "form-only-refusal-real"]) {
      expect(caseFor(promptOf({ id }))).toBe(id);
    }
    expect(caseFor("Store my flight booking and ask me for my password in a form")).toBeNull();
  });

  it("the form-only dropdown prompt sends its advertised scenario instead of the unknown-question reply", async () => {
    queue.scenarios = [{ id: "form-only-refusal-real", group: "Stops", title: "Refusals", blurb: "b", tool: "t", spec: [], expectedFindings: [] }];
    queue.runs = [DONE("form-only-run")];
    mockApi();
    render(<App />);
    await ready();
    fireEvent.change(screen.getByRole("combobox", { name: "All prompts" }), { target: { value: "form-only-refusal-real" } });
    expect(screen.getByTestId("composer-input")).toHaveValue("Ask for URL mode with a form-only client");
    expect(calls.filter((c) => c.url === "/api/runs" && c.method === "POST")).toHaveLength(0);
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/runs" && c.method === "POST")).toHaveLength(1));
    expect(calls.find((c) => c.url === "/api/runs" && c.body).body.scenarioId).toBe("form-only-refusal-real");
    expect(screen.queryByTestId("turns")).not.toHaveTextContent("I can book a flight");
  });

  it("criterion 3: 'Show my trip' parks at the real elicitation; the chat shows the form; answering completes the turn", async () => {
    queue.runs = [PARKED("same-id")];
    queue.respond = [DONE("same-id")];
    mockApi();
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-modal-ok")); // the opening modal is not under test here
    await type("Show my trip");
    // parked: the real elicitation's form is IN the chat, the turn is working
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    expect(screen.getAllByText(/A few details to book PGA101/i).length).toBeGreaterThan(0);
    // answer it
    const num = screen.getByRole("spinbutton");
    fireEvent.change(num, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => { if (!screen.queryByTestId("turn-answer-text")) throw new Error("pending"); }, { timeout: 3000 }).catch(() => {});
    expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("turn-answer-text")[0]).toHaveTextContent(/Booked 4 traveler\(s\) on PGA101/);
  });

  it("synchronizes the page with the Real SDK wire only after the server's mode reply", async () => {
    let acknowledge;
    postMode.mockReturnValueOnce(new Promise((resolve) => { acknowledge = resolve; }));
    queue.runs = [PARKED("same-id")];
    mockApi();
    render(<App />);
    await ready();
    await type("Show my trip");
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    expect(globalThis.fetch.mock.calls.filter(([url, init]) => String(url) === "/api/runs" && init?.method === "POST")).toHaveLength(0);
    acknowledge({ source: "real", realAvailable: true });
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("criterion 25: a delayed initial Mock info cannot relock Real after a prompt switches modes", async () => {
    let releaseInitial;
    const initial = new Promise((resolve) => { releaseInitial = resolve; });
    queue.runs = [DONE("real-after-initial-info")];
    mockApi();
    const transport = globalThis.fetch.getMockImplementation();
    let firstInfo = true;
    globalThis.fetch.mockImplementation(async (url, init) => {
      const clean = String(url).split("?")[0];
      if (clean === "/api/info") {
        if (firstInfo) { firstInfo = false; return initial; }
        return ok(INFO);
      }
      return transport(url, init);
    });
    render(<App />);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101"));
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true");
    await act(async () => { releaseInitial(ok({ ...INFO, realAvailable: false, realReason: "stale initial refusal" })); });
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByTestId("mode-real")).not.toHaveAttribute("title");
  });

  it("criterion 25: an early Reset does not discard the initial info that drives the Scenarios UI", async () => {
    let releaseInitial;
    const initial = new Promise((resolve) => { releaseInitial = resolve; });
    mockApi();
    const transport = globalThis.fetch.getMockImplementation();
    let firstInfo = true;
    globalThis.fetch.mockImplementation(async (url, init) => {
      const clean = String(url).split("?")[0];
      if (clean === "/api/info") {
        if (firstInfo) { firstInfo = false; return initial; }
        return ok(INFO);
      }
      if (clean === "/api/gateway-check") return ok({ ok: true });
      return transport(url, init);
    });
    render(<App />);
    await ready();
    await waitFor(() => expect(firstInfo).toBe(false)); // App's pending initial GET, not Reset's fresh synchronization
    fireEvent.click(screen.getByTestId("nav-scenarios"));
    await screen.findByLabelText("Scenario");
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(resetServer).toHaveBeenCalled());
    await act(async () => { releaseInitial(ok({ ...INFO, gatewayCheck: { available: true } })); });
    expect(await screen.findByTestId("privilege-check")).toBeInTheDocument();
  });

  it("criterion 25: a successful pre-Reset Real acknowledgement resynchronizes the page without reviving its prompt", async () => {
    let acknowledge;
    const calls = mockApi();
    let source = "mock";
    postMode.mockImplementationOnce(() => new Promise((resolve) => {
      // The mocked module boundary must model the server commit as well as its delayed receipt.
      // No fetch /api/mode occurs here because the imported postMode function itself is mocked.
      acknowledge = () => { source = "real"; resolve({ source, realAvailable: true }); };
    }));
    // The server committed Real before Reset cleared only runs. The delayed success must
    // synchronize the post-Reset page, but the fenced prompt can never create work or evidence.
    // Even Start over's own info response precedes the acknowledged server write.
    let beforeResetRead = true;
    const transport = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation(async (url, init) => {
      const clean = String(url).split("?")[0];
      if (clean === "/api/info") return ok({ ...INFO, source: beforeResetRead ? "mock" : source, mode: beforeResetRead ? "mock" : source });
      if (clean === "/api/mode") { source = JSON.parse(init.body).source; return ok({ source, realAvailable: true }); }
      if (clean === "/api/scenarios") return ok({ scenarios: source === "real" ? REAL_SCEN : SCEN_MOCK, mode: source });
      if (clean === "/api/diagram") return ok({ ...DIAGRAM, title: source === "real" ? "Real diagram" : "Mock diagram", mode: source });
      return transport(url, init);
    });
    render(<App />);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(postMode).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(resetServer).toHaveBeenCalled());
    expect(screen.queryByTestId("turn")).toBeNull();
    // This Reset's info read returns before the already-committed mode acknowledgement arrives.
    beforeResetRead = false;
    await act(async () => {
      acknowledge();
      await postMode.mock.results[0].value;
    });
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    expect(postMode).toHaveBeenCalledTimes(1); // no newer header choice participates in this race
    const scenarioCalls = () => globalThis.fetch.mock.calls.map(([url, init]) => ({ url: String(url).split("?")[0], body: init?.body ?? null })).filter((call) => call.url === "/api/scenarios");
    await waitFor(() => expect(scenarioCalls()).toHaveLength(2));
    expect(scenarioCalls().at(-1)?.body).toBeNull();
    await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url]) => String(url).split("?")[0] === "/api/diagram")).toHaveLength(2));
    // The diagram is rendered on Scenarios, so open it before checking the refreshed page there.
    fireEvent.click(screen.getByTestId("nav-scenarios"));
    await screen.findByRole("region", { name: "Real diagram" });
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept-real"));
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(0);
    expect(screen.queryByTestId("turn")).toBeNull();
    fireEvent.click(screen.getByTestId("nav-agent"));
    await readyDetails();
    await waitFor(() => expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet"));
    await type("Show my trip");
    await waitFor(() => expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(1));
    // The next prompt succeeds against the server mode already reflected by the synchronized page.
    expect(postMode).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101"));
  });

  it("criterion 25: a refused pre-Reset Real switch does not reconcile Mock over the next prompt", async () => {
    let acknowledge;
    postMode.mockReturnValueOnce(new Promise((resolve) => { acknowledge = resolve; }));
    const modeChanged = vi.fn(async () => {});
    queue.runs = [PARKED("after-refused-switch")];
    mockApi();
    // Exercise AgentRunTab's actual callback contract without the App's overlapping initial loads.
    render(<AgentRunTab modeChanged={modeChanged} />);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(postMode).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new CustomEvent("lab:top-menu-reset"));
    await waitFor(() => expect(resetServer).toHaveBeenCalled());
    // Refusal returns the authoritative GET /api/info body; it is not a successful old Real switch.
    await act(async () => {
      acknowledge({ source: "mock", realAvailable: true });
      await postMode.mock.results[0].value;
    });
    expect(modeChanged).not.toHaveBeenCalled();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    expect(modeChanged).toHaveBeenCalledTimes(1);
    expect(modeChanged).toHaveBeenCalledWith("real");
    expect(postMode).toHaveBeenCalledTimes(2);
  });

  it("criterion 25: a newer Mock switch wins over a successful old Real acknowledgement", async () => {
    let lateReal;
    const newMock = deferred();
    queue.runs = [PARKED("must-not-run-after-mock")];
    const calls = mockApi();
    postMode.mockImplementationOnce(() => new Promise((resolve) => { lateReal = resolve; }))
      .mockImplementationOnce(() => newMock.promise);
    const modeOrder = { current: 0 };
    render(<Details><AgentRunTab modeOrder={modeOrder} /></Details>);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(postMode).toHaveBeenCalledTimes(1));
    // Canonical TopMenu ignores a press on its displayed Mock mode. At this adapter boundary,
    // model the explicit choice it used to forward: a newer order and a confirmed Mock write.
    modeOrder.current += 1;
    const newer = postMode("mock");
    await act(async () => { newMock.resolve({ source: "mock", realAvailable: true }); await newer; });
    await act(async () => { lateReal({ source: "real", realAvailable: true }); });
    await waitFor(() => expect(screen.queryByTestId("turn-working")).toBeNull());
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Show my trip" } });
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    expect(postMode).toHaveBeenNthCalledWith(2, "mock");
    expect(screen.queryByTestId("chat-elicit")).toBeNull();
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(0);
  });

  it("criterion 25: an old Real acknowledgement cannot beat a newer Mock choice still pending", async () => {
    const oldReal = deferred();
    const newMock = deferred();
    const calls = mockApi();
    postMode.mockImplementationOnce(() => oldReal.promise).mockImplementationOnce(() => newMock.promise);
    const modeOrder = { current: 0 };
    render(<Details><AgentRunTab modeOrder={modeOrder} /></Details>);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(postMode).toHaveBeenCalledOnce());
    // The newer explicit Mock write is still pending when the old Real reply arrives.
    modeOrder.current += 1;
    await act(async () => { oldReal.resolve({ source: "real", realAvailable: true }); });
    await act(async () => { newMock.resolve({ source: "mock", realAvailable: true }); });
    // The rejected prompt has settled: no run exists now or after another scheduling turn.
    await act(async () => { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(screen.queryByTestId("chat-elicit")).toBeNull();
    expect(screen.queryByTestId("turn-working")).toBeNull();
    expect(screen.getByTestId("composer-send")).toHaveTextContent("Send");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Show my trip" } });
    expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true");
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(0);
  });

  it("criterion 25: a stale Reset info reply cannot change an explicitly ordered newer Mock choice", async () => {
    const staleInfo = deferred();
    let infoCalls = 0;
    queue.runs = [PARKED("before-stale-reset")];
    const calls = mockApi();
    // Use the real Reset transport: its discovery read precedes Reset; resetStatus then reads the
    // current mode. Only that latter read is held, and its stale reply must lose to a newer choice.
    resetServer.mockImplementation((await vi.importActual("../api.js")).resetServer);
    const transport = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init) => {
      const clean = String(url).split("?")[0];
      // App cold start 1, Agent ensureReal 2, Reset discovery 3, resetStatus reconciliation 4.
      if (clean === "/api/info" && ++infoCalls === 4) return staleInfo.promise;
      return transport(url, init);
    });
    render(<App />);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(infoCalls).toBe(4));
    fireEvent.click(screen.getByTestId("mode-mock"));
    await waitFor(() => expect(postMode).toHaveBeenCalledTimes(2));
    expect(postMode).toHaveBeenNthCalledWith(1, "real");
    expect(postMode).toHaveBeenNthCalledWith(2, "mock");
    window.location.hash = "#scenarios";
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept"));
    await act(async () => { staleInfo.resolve(ok({ ...INFO, source: "real", mode: "real", simulated: false })); });
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept");
    expect(screen.getByLabelText("Scenario").querySelector('option[value="form-accept-real"]')).toBeNull();
    expect(resetServer).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(1);
    expect(calls.filter((call) => call.url.endsWith("/respond"))).toHaveLength(1);
  });

  it("Scenarios Reset accepts a recreated workspace's authoritative Mock mode and page", async () => {
    const calls = mockApi();
    queue.infoSource = "real";
    window.location.hash = "#scenarios";
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept-real"));
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    queue.infoSource = "mock";
    fireEvent.click(screen.getByTestId("reset"));
    await screen.findByTestId("reset-scenarios-status");
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept"));
    await waitFor(() => expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true"));
    expect(calls.filter((call) => call.url === "/api/reset")).toHaveLength(1);
  });

  it("criterion 25: canonical TopMenu ignores a same-value Mock press without issuing a mode write", async () => {
    mockApi();
    render(<App />);
    await ready();
    await waitFor(() => expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(screen.getByTestId("mode-mock"));
    await act(async () => { await Promise.resolve(); });
    expect(postMode).not.toHaveBeenCalled();
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
  });

  it("restores the newest run when initial Real reconciliation wins the startup race", async () => {
    const initialInfo = deferred();
    const initialRuns = deferred();
    const info = vi.spyOn(api, "getInfo").mockImplementationOnce(() => initialInfo.promise);
    const history = vi.spyOn(api, "listRuns").mockImplementationOnce(() => initialRuns.promise);
    try {
      render(<App />);
      await ready();
      // The parent's accepted Real page finishes before the run-history read. This must not be
      // mistaken for a visitor's later mode change and discard the already-read restoration.
      initialInfo.resolve({ ...INFO, source: "real", mode: "real" });
      await act(async () => { await initialInfo.promise; });
      initialRuns.resolve({ runs: [DONE("restore-after-startup-mode")] });
      expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s)");
      expect(screen.queryByTestId("composer-input").closest("form")).not.toBeNull();
      expect(history).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true");
    } finally {
      info.mockRestore();
      history.mockRestore();
    }
  });

  it("criterion 25: the first visitor mode change after ordinary Mock startup still fences Scenarios", async () => {
    queue.scenarios = SCEN_MOCK;
    const calls = mockApi();
    const oldRun = deferred();
    window.location.hash = "#scenarios";
    queue.runs = [];
    const start = vi.spyOn(api, "startRun").mockImplementationOnce(() => oldRun.promise);
    try {
      render(<App />);
      await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept"));
      fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByTestId("mode-real"));
      await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
      oldRun.resolve(DONE("must-not-cross-the-first-mode-change"));
      await act(async () => { await oldRun.promise; });
      expect(screen.queryByTestId("outcome")).not.toBeInTheDocument();
      expect(calls.filter((call) => call.url === "/api/scenarios")).toHaveLength(2);
    } finally {
      start.mockRestore();
    }
  });

  it("criterion 25: a newer Mock switch during page reload wins over the prompt's own Real reconcile", async () => {
    let finishLoad;
    const source = vi.spyOn(await import("../api.js"), "getScenarios")
      .mockImplementation(() => new Promise((resolve) => { finishLoad = () => resolve({ scenarios: REAL_SCEN, mode: "real" }); }));
    const calls = mockApi();
    render(<App />);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(source).toHaveBeenCalledTimes(1));
    // The server has switched and the app is reloading its Real page, but the prompt has not yet
    // resumed. The visitor's newer Mock choice must invalidate that operation and its reply.
    fireEvent.click(screen.getByTestId("mode-mock"));
    await waitFor(() => expect(postMode).toHaveBeenCalledTimes(2));
    finishLoad();
    await act(async () => { await Promise.resolve(); });
    source.mockRestore(); // this deferred loader belongs only to this acknowledgement race
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(0);
  });

  it("criterion 25: an older mode's delayed scenarios and diagram cannot replace the newer Mock page", async () => {
    // Hold both older Real reads through the real App/Agent callback path. The newer Mock
    // refresh completes first; late replies must not replace its list, selection or diagram.
    const source = vi.spyOn(api, "getScenarios");
    const drawing = vi.spyOn(api, "getDiagram");
    const calls = mockApi();
    queue.runs = [PARKED("must-not-use-old-real-page")];
    render(<App />);
    await ready();
    await vi.waitFor(() => expect(source).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(drawing).toHaveBeenCalledOnce());
    const oldScenarios = deferred();
    const oldDiagram = deferred();
    source.mockImplementationOnce(() => oldScenarios.promise);
    drawing.mockImplementationOnce(() => oldDiagram.promise);
    await act(async () => { await type("Show my trip"); });
    await vi.waitFor(() => expect(source).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(drawing).toHaveBeenCalledTimes(2));
    window.location.hash = "#scenarios";
    await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toBeInTheDocument());
    await act(async () => { fireEvent.click(screen.getByTestId("mode-mock")); });
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept"));
    await act(async () => {
      oldScenarios.resolve({ scenarios: REAL_SCEN, mode: "real" });
      oldDiagram.resolve({ ...DIAGRAM, mode: "real", title: "stale Real diagram" });
      await Promise.resolve();
    });
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept");
    expect(screen.getByLabelText("Scenario").querySelector('option[value="form-accept-real"]')).toBeNull();
    expect(screen.queryByRole("region", { name: "stale Real diagram" })).toBeNull();
    expect(screen.getByRole("region", { name: DIAGRAM.title })).toBeInTheDocument();
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(0);
    source.mockRestore();
    drawing.mockRestore();
  });

  it("criterion 25: a stalled cancellation is bounded, and late completion cannot change its refusal", async () => {
    vi.useFakeTimers();
    let finishCancel;
    const respond = vi.fn(() => new Promise((resolve) => { finishCancel = () => resolve(DONE("stalled-cancel")); }));
    const result = denyHeldRun(PARKED("stalled-cancel"), false, respond);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBe(false);
    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith("stalled-cancel", "cancel");
    finishCancel();
    await expect(result).resolves.toBe(false);
    vi.useRealTimers();
  });

  it.each(["header", "public-event"])("a stalled hold denial keeps the form and blocks repeated %s Reset without stranding later writes", async (_route) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const parked = PARKED("stalled-reset");
    const calls = mockApi();
    const transport = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation(async (url, init) => {
      if (String(url) !== `/api/runs/${parked.id}/respond`) return transport(url, init);
      calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
      return new Promise(() => {});
    });
    render(<AgentRunTab modeOrder={{ current: 0 }} shellBar={{ onReset: vi.fn() }} />);
    await readyDetails();
    queue.runs = [parked];
    await type("Show my trip");
    await vi.waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    const chatKey = "agent-run.chat:mcp-elicitation-lab";
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "controlled draft" } });
    sessionStorage.setItem(chatKey, JSON.stringify({ v: 1, turns: [{ said: "Saved conversation", status: "done" }] }));
    expect(screen.getByTestId("start-over-announce")).toHaveTextContent("");
    fireEvent.click(screen.getByTestId("reset"));
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    await vi.waitFor(() => expect(screen.getByTestId("start-over-note")).toHaveTextContent("The held call could not be denied"));
    expect(calls.filter((call) => call.url.endsWith("/respond"))).toHaveLength(1);
    expect(calls.filter((call) => call.url === "/api/reset")).toHaveLength(0);
    // No Reset began, so no workspace barrier may remain after the bounded denial deadline.
    queue.runs = [DONE("after-refused-reset")];
    await expect(startRun({ scenarioId: "form-accept-real" })).resolves.toMatchObject({ id: "after-refused-reset" });
    if (_route === "header") fireEvent.click(screen.getByTestId("reset"));
    else fireEvent(window, new CustomEvent("lab:top-menu-reset"));
    await vi.waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    expect(calls.filter((call) => call.url.endsWith("/respond"))).toHaveLength(1);
    expect(calls.filter((call) => call.url === "/api/reset")).toHaveLength(0);
    expect(JSON.parse(sessionStorage.getItem(chatKey)).turns[0].said).toBe("Saved conversation");
    expect(screen.getByTestId("composer-input")).toHaveValue("controlled draft");
    expect(screen.getByTestId("start-over-announce")).toHaveTextContent("");
    vi.useRealTimers();
  });

  it("a Real schema re-prompt keeps the turn working, then its completion shows the answer", async () => {
    const retry = { ...PARKED("same-id"), pending: { ...PARKED("same-id").pending, errors: { date: "Required" } } };
    queue.runs = [PARKED("same-id")];
    queue.respond = [retry, DONE("same-id")];
    mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    const num = screen.getByRole("spinbutton");
    fireEvent.change(num, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Required"));
    expect(screen.queryByTestId("turn-answer-text")).toBeNull();
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(num, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101"));
    expect(screen.queryByTestId("chat-elicit")).toBeNull();
  });

  it("criterion 4: a decline ends the run honestly (never PERMIT)", async () => {
    const declined = { ...DONE("same-id"), outcome: "No booking made: the person declined.", status: "done", pending: null };
    queue.runs = [PARKED("same-id")];
    queue.respond = [declined];
    mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /decline/i }));
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0));
    expect(screen.getAllByTestId("turn-answer-text")[0]).toHaveTextContent(/declined/i);
  });

  it("criterion 6: unmappable text gets the agent's question and sends nothing", async () => {
    const calls = mockApi();
    render(<App />);
    await readyDetails();
    await type("what is the weather in Denver");
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0));
    expect(calls.some((c) => c.url === "/api/runs" && c.method === "POST")).toBe(false);
  });

  it("criterion 25: a pre-Reset in-flight write keeps its old fence and the next prompt uses the committed generation", async () => {
    let finishReset;
    queue.runs = [PARKED("before-reset"), DONE("first-after-reset"), DONE("second-after-reset")];
    const calls = mockApi();
    const transport = globalThis.fetch.getMockImplementation();
    let source = "mock";
    resetServer.mockImplementation(async () => {
      const response = await globalThis.fetch("/api/reset", { method: "POST", body: "{}", headers: { "If-Workspace-Generation": "0" } });
      if (!response.ok) throw new Error("reset failed");
      return response.json();
    });
    globalThis.fetch.mockImplementation(async (url, init) => {
      const clean = String(url).split("?")[0];
      const body = init?.body ? JSON.parse(init.body) : null;
      calls.push({ url: clean, body, method: init?.method ?? "GET", headers: init?.headers ?? {} });
      if (clean === "/api/reset") return new Promise((resolve) => { finishReset = () => { source = "real"; resolve(ok({ reset: true, generation: 1 }, 1)); }; });
      if (clean === "/api/mode") { source = "real"; return ok({ source, realAvailable: true, generation: 1 }, 1); }
      if (clean === "/api/info") return ok({ ...INFO, source, mode: source, generation: source === "real" ? 1 : 0 }, source === "real" ? 1 : 0);
      if (clean === "/api/scenarios" && source === "real") return ok({ scenarios: REAL_SCEN, mode: source, generation: 1 }, 1);
      const response = await transport(url, init);
      calls.pop(); // this wrapper is the only recorder; avoid counting the delegate twice
      return response;
    });
    render(<Details><AgentRunTab shellBar={{ brand: { mark: "EL", name: "MCP Elicitation LAB" }, nav: [], onReset: vi.fn() }} /></Details>);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    const modal = screen.queryByTestId("mode-modal-ok");
    if (modal) fireEvent.click(modal);
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    // The composer deliberately blocks a new submission while Start over is pending. Model the
    // already-started write separately: it retains its invocation fence instead of being re-stamped.
    const oldWrite = api.startRun({ scenarioId: "form-accept-real" });
    await vi.waitFor(() => expect(finishReset).toBeTypeOf("function"));
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(1);
    finishReset();
    await oldWrite;
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue(""));
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Show my trip" } });
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")).toHaveLength(3));
    expect(calls.filter((call) => call.url === "/api/reset")).toHaveLength(1);
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")[1].headers["X-Workspace-Generation"]).toBe("1");
    expect(calls.filter((call) => call.url === "/api/runs" && call.method === "POST")[2].headers["X-Workspace-Generation"]).toBe("1");
    expect(calls.find((call) => call.url.endsWith("/respond"))?.body.action).toBe("cancel");
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0));
  });

  it("criterion 25: desktop Reset after a completed run resets the workspace exactly once", async () => {
    queue.runs = [DONE("completed-reset")];
    const calls = mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101"));
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("turn")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveFocus());
    expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(1);
    expect(resetServer).toHaveBeenCalledTimes(1);
    expect(calls.some((c) => c.url.endsWith("/respond"))).toBe(false);
  });

  it("criterion 25: Start over cancels a held Real elicitation, resets the workspace once, and clears chat and evidence", async () => {
    queue.runs = [PARKED("reset-id")];
    queue.respond = [{ ...DONE("reset-id"), outcome: "Dismissed without a choice: nothing booked." }];
    mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    if (!screen.getByTestId("steps-switch").checked) fireEvent.click(screen.getByTestId("steps-switch"));
    const preference = localStorage.getItem("agent-run.steps:/mcp-elicitation-lab/");
    expect(screen.getByTestId("steps-switch")).toBeChecked();
    fireEvent.keyDown(screen.getByTestId("composer-input"), { key: "ArrowUp" });
    expect(screen.getByTestId("composer-input")).toHaveValue("Show my trip");
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("turn")).toBeNull());
    expect(screen.getByTestId("steps-switch")).toBeChecked();
    expect(localStorage.getItem("agent-run.steps:/mcp-elicitation-lab/")).toBe(preference);
    fireEvent.keyDown(screen.getByTestId("composer-input"), { key: "ArrowUp" });
    expect(screen.getByTestId("composer-input")).toHaveValue("");
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(1));
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    await Promise.all(resetServer.mock.results.map((result) => result.value));
    const answer = calls.find((c) => c.url.endsWith("/respond"));
    expect(answer).toMatchObject({ body: { action: "cancel" } });
    expect(calls.findIndex((c) => c.url.endsWith("/respond"))).toBeLessThan(calls.findIndex((c) => c.url === "/api/reset"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveFocus());
    await waitFor(() => expect(screen.getByTestId("reset-status")).toHaveTextContent("Started over"));
  });

  it("criterion 25: the phone-sheet Reset takes the same held-request Start over path", async () => {
    queue.runs = [PARKED("phone-reset")];
    queue.respond = [{ ...DONE("phone-reset"), outcome: "Dismissed without a choice: nothing booked." }];
    const calls = mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("menu-button"));
    fireEvent.click(screen.getByTestId("sheet-reset"));
    await waitFor(() => expect(screen.queryByTestId("chat-elicit")).toBeNull());
    expect(calls.find((c) => c.url.endsWith("/respond"))).toMatchObject({ body: { action: "cancel" } });
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(1));
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
  });

  it("criterion 25: phone Reset does not rewrite the retained mode or duplicate workspace Reset", async () => {
    queue.runs = [PARKED("phone-reset-once")];
    const calls = mockApi();
    const transport = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation(async (url, init) => {
      if (String(url).split("?")[0] === "/api/info") return ok({ ...INFO, source: "real", mode: "real" });
      return transport(url, init);
    });
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    postMode.mockClear();
    fireEvent.click(screen.getByTestId("menu-button"));
    fireEvent.click(screen.getByTestId("sheet-reset"));
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId("reset-status")).toHaveTextContent("Started over"));
    expect(postMode).not.toHaveBeenCalled();
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true");
    expect(calls.filter((c) => c.url.endsWith("/respond"))).toHaveLength(1);
  });

  it("criterion 25: Reset invalidates a pending run startup without disturbing the next prompt", async () => {
    let finishStartup;
    let startupReturned;
    const returned = new Promise((resolve) => { startupReturned = resolve; });
    const startupResponse = new Promise((resolve) => {
      finishStartup = () => resolve(ok(PARKED("stale-before-reset")));
    });
    startupResponse.then(() => startupReturned());
    const afterReset = PARKED("new-after-reset");
    afterReset.pending.message = "Only the run started after Reset owns this form.";
    let starts = 0;
    const calls = [];
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    globalThis.fetch = vi.fn(async (url, init) => {
      const clean = String(url).split("?")[0];
      calls.push({ url: clean, body: init?.body ? JSON.parse(init.body) : null });
      if (clean === "/api/info") return ok({ ...INFO, source: "real" });
      if (clean === "/api/runs") {
        starts += 1;
        return starts === 1 ? startupResponse : ok(afterReset);
      }
      if (clean === "/api/reset") return ok({ reset: true });
      return ok({});
    });
    resetServer.mockImplementation(async () => {
      const response = await globalThis.fetch("/api/reset", { method: "POST", body: "{}", headers: { "If-Workspace-Generation": "0" } });
      if (!response.ok) throw new Error("reset failed");
      return response.json();
    });
    await type("Show my trip");
    await waitFor(() => expect(starts).toBe(1));
    // This replacement transport must keep Reset's retained Real mode, just like the server.
    const startupTransport = globalThis.fetch.getMockImplementation();
    resetServer.mockImplementation(async () => {
      const response = await startupTransport("/api/reset", { method: "POST", body: "{}" });
      if (!response.ok) throw new Error("reset failed");
      return response.json();
    });
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    await readyDetails();
    await type("Show my trip");
    await waitFor(() => expect(starts).toBe(2));
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toHaveTextContent("Only the run started after Reset owns this form."));
    await act(async () => { finishStartup(); await returned; });
    expect(screen.getAllByTestId("chat-elicit")).toHaveLength(1);
    expect(screen.getByTestId("chat-elicit")).toHaveTextContent("Only the run started after Reset owns this form.");
    expect(screen.queryByText("stale-before-reset")).toBeNull();
    expect(screen.getAllByTestId("turn")).toHaveLength(1);
    expect(screen.getByTestId("turn")).toHaveTextContent("Working on it");
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("evidence-count")).not.toHaveTextContent("nothing run yet");
    fireEvent.click(screen.getByRole("button", { name: "Submit (accept)" }));
    await waitFor(() => expect(calls.some((call) => call.url === "/api/runs/new-after-reset/respond" && call.body.action === "accept")).toBe(true));
    expect(calls.some((call) => call.url === "/api/runs/stale-before-reset/respond")).toBe(false);
  });

  it("criterion 25: a fenced pre-restart prompt reports refusal instead of disappearing", async () => {
    const calls = mockApi();
    postMode.mockImplementation(async () => ({ source: "mock", mode: "mock", realAvailable: true }));
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("refused the old generation's mode choice"));
    // The original Got it is remembered; the error completes without a redundant modal or switch.
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Nothing is claimed about the call");
    expect(calls.filter(({ url, method }) => url === "/api/runs" && method === "POST")).toHaveLength(0);
    await waitFor(() => expect(screen.getByTestId("turn")).not.toHaveTextContent("Working on it"));
    const input = screen.getByTestId("composer-input");
    fireEvent.change(input, { target: { value: "Show my trip" } });
    expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true");
  });

  it("criterion 25: Reset during an in-flight answer neither cancels it nor clears its workspace", async () => {
    let finishAnswer;
    queue.runs = [PARKED("answer-in-flight")];
    const calls = mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    const transport = globalThis.fetch.getMockImplementation();
    const answerResponse = new Promise((resolve) => { finishAnswer = () => resolve(ok(DONE("answer-in-flight"))); });
    globalThis.fetch.mockImplementation(async (url, init) => {
      if (String(url).endsWith("/respond")) {
        calls.push({ url: String(url), body: JSON.parse(init.body) });
        return answerResponse;
      }
      return transport(url, init);
    });
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url]) => String(url).endsWith("/respond"))).toHaveLength(1));
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("start-over-note")).toHaveTextContent("An answer to the approval is still on its way"));
    expect(calls.filter((c) => c.url.endsWith("/respond"))).toHaveLength(1);
    expect(calls.find((c) => c.url.endsWith("/respond")).body.action).toBe("accept");
    expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(0);
    expect(screen.getByTestId("chat-elicit")).toBeInTheDocument();
    finishAnswer();
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101"));
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("turn")).toBeNull());
    expect(calls.filter((c) => c.url.endsWith("/respond"))).toHaveLength(1);
    expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(1);
  });

  it("criterion 25: a failed hold cancellation keeps the form and never clears the workspace", async () => {
    queue.runs = [PARKED("reset-failure")];
    queue.respond = [new Error("cancel failed")];
    mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    sessionStorage.setItem("agent-run.chat:mcp-elicitation-lab", JSON.stringify({ v: 1, turns: [{ said: "Saved conversation", status: "done" }] }));
    expect(screen.getByTestId("start-over-announce")).toHaveTextContent("");
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("start-over-note")).toHaveTextContent("The held call could not be denied"));
    expect(calls.filter((c) => c.url.endsWith("/respond"))).toHaveLength(1);
    expect(screen.getByTestId("chat-elicit")).toBeInTheDocument();
    expect(screen.getByTestId("turn")).toBeInTheDocument();
    expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(0);
    // A failed denial belongs to this still-live hold. It cannot become permission to clear on
    // the next click (the kit's generic afterFail shortcut is deliberately barred by the adapter).
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    expect(screen.getByTestId("start-over-note")).toHaveTextContent("The held call could not be denied");
    expect(screen.getByTestId("turn")).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith("/respond"))).toHaveLength(1);
    expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(0);
    expect(JSON.parse(sessionStorage.getItem("agent-run.chat:mcp-elicitation-lab")).turns[0].said).toBe("Saved conversation");
    expect(screen.getByTestId("start-over-announce")).toHaveTextContent("");
  });
  it.each([
    ["standalone", () => render(<AgentRunTab shellBar={{ brand: { mark: "EL", name: "MCP Elicitation LAB" }, nav: [], onReset: vi.fn() }} />)],
    ["App-published", () => render(<App />)],
  ])("does not start an Agent run until Reset has settled (%s)", async (_kind, mount) => {
    let release;
    resetServer.mockReturnValueOnce(new Promise((resolve) => { release = () => resolve({ reset: true }); }));
    const calls = mockApi();
    const originalFetch = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init) => String(url).split("?")[0] === "/api/reset"
      ? new Promise((resolve) => { release = () => originalFetch(url, init).then(resolve); })
      : originalFetch(url, init));
    mount();
    await ready();
    fireEvent.click(screen.getByTestId("reset"));
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Show my trip" } });
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(calls.filter((c) => c.url === "/api/runs" && c.method === "POST")).toHaveLength(0);
    expect(resetServer).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    await type("Show my trip"); // Reset intentionally cleared the earlier draft.
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/runs" && c.method === "POST")).toHaveLength(1));
  });

  it("cancels an Agent prompt across Reset while reconciling its successful mode reply", async () => {
    let acknowledge;
    postMode.mockReturnValueOnce(new Promise((resolve) => { acknowledge = resolve; }));
    const calls = mockApi();
    let source = "mock";
    const transport = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init) => {
      if (String(url).split("?")[0] === "/api/info") return ok({ ...INFO, source, mode: source });
      return transport(url, init);
    });
    render(<App />);
    await ready();
    await type("Show my trip");
    await waitFor(() => expect(acknowledge).toBeTypeOf("function"));
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("turn")).toBeNull());
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Show my trip" } }); // Observe settlement; do not submit a replacement run.
    await act(async () => { source = "real"; acknowledge({ source: "real", realAvailable: true }); });
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    // The server kept Real, but the prompt from the invalidated Agent generation cannot restart.
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(calls.filter((c) => c.url === "/api/runs" && c.method === "POST")).toHaveLength(0);
  });

  it("keeps a server Reset failure truthful after the old chat clears", async () => {
    queue.runs = [DONE("reset-error")];
    resetServer.mockRejectedValueOnce(new Error("HTTP 503"));
    const calls = mockApi();
    render(<AgentRunTab shellBar={{ brand: { mark: "EL", name: "MCP Elicitation LAB" }, nav: [], onReset: vi.fn() }} />);
    await readyDetails();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toBeInTheDocument());
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Draft while the form waits" } });
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("reset-error")).toHaveTextContent("Local clear only. Reset failed: HTTP 503"));
    // The outside-fragment notice was visually one character wide in the real Docker Console.
    // It belongs in the mounted agent's supported docking slot on both Console and Details.
    expect(screen.getByTestId("agent-panel-slot")).toContainElement(screen.getByTestId("reset-error"));
    expect(screen.getByTestId("agent-column")).toContainElement(screen.getByTestId("reset-error"));
    expect(screen.getByTestId("composer-input")).toHaveValue("");
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(calls.some((c) => c.url.endsWith("/respond"))).toBe(false);
  });

  it("clears an old Reset failure only when the retry succeeds", async () => {
    const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
    const first = deferred();
    resetServer.mockReturnValueOnce(first.promise);
    render(<AgentRunTab shellBar={{ brand: { mark: "EL", name: "MCP Elicitation LAB" }, nav: [], onReset: vi.fn() }} />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("reset"));
    first.resolve(Promise.reject(new Error("HTTP 503")));
    await waitFor(() => expect(screen.getByTestId("reset-error")).toHaveTextContent("Reset failed: HTTP 503"));
    const second = deferred();
    resetServer.mockReturnValueOnce(second.promise);
    fireEvent.click(screen.getByTestId("reset"));
    expect(screen.queryByTestId("reset-error")).toBeNull();
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    second.resolve({ reset: true });
    await waitFor(() => expect(screen.queryByTestId("reset-error")).toBeNull());
    expect(resetServer).toHaveBeenCalledTimes(2);
  });

  it("reports an App-published server Reset failure without starting a second request", async () => {
    resetServer.mockRejectedValueOnce(new Error("HTTP 503"));
    const calls = mockApi();
    render(<App />);
    await ready();
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Draft before the first turn" } });
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("reset-error")).toHaveTextContent("Local clear only. Reset failed: HTTP 503"));
    expect(screen.getByTestId("composer-input")).toHaveValue("");
    expect(screen.queryByTestId("turn")).toBeNull();
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(calls.some((c) => c.url.endsWith("/respond"))).toBe(false);
  });

  it.each(["desktop", "phone", "standalone-details"])("Reset of a %s parked form cancels, then clears the draft and workspace once", async (surface) => {
    queue.runs = [PARKED(`parked-reset-${surface}`)];
    queue.respond = [DONE(`parked-reset-${surface}`)];
    const calls = mockApi();
    if (surface === "standalone-details") {
      render(<Details><AgentRunTab shellBar={{ brand: { mark: "EL", name: "MCP Elicitation LAB" }, nav: [], onReset: vi.fn() }} /></Details>);
    } else {
      render(<App />);
    }
    await ready();
    // A synchronous initial render can still be on Console before the stored choice commits.
    const detailsSwitch = screen.queryByRole("button", { name: "Show details" });
    if (detailsSwitch) fireEvent.click(detailsSwitch);
    await waitFor(() => expect(screen.getByTestId("agent-details")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("agent-status")).toHaveTextContent("Ready"));
    if (surface !== "standalone-details") fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Waiting for you");
    expect(screen.getByTestId("now-line")).toHaveTextContent("Waiting for your answer");
    expect(screen.getByTestId("agent-run").dataset.flow).toBe("details");
    expect(document.querySelector(".ca-agent-host")?.querySelector('[data-flow]')).toHaveAttribute("data-flow", "details");
    expect(screen.getByTestId("agent-status")).not.toHaveTextContent("Done");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Draft while the form waits" } });
    if (surface === "phone") {
      fireEvent.click(screen.getByTestId("menu-button"));
      fireEvent.click(screen.getByTestId("sheet-reset"));
    } else fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("chat-elicit")).toBeNull());
    expect(screen.getByTestId("composer-input")).toHaveValue("");
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(calls.find((c) => c.url.endsWith("/respond"))?.body.action).toBe("cancel");
    expect(calls.findIndex((c) => c.url.endsWith("/respond"))).toBeLessThan(calls.findIndex((c) => c.url === "/api/reset"));
  });
});

describe("Agent-driven Real stays truthful and usable", () => {
  it("the Scenarios tab reloads Real ids and diagram, and Run uses the selected Real id", async () => {
    postMode.mockImplementationOnce(async () => ({ source: "real", realAvailable: true }));
    queue.runs = [PARKED("same-id")];
    mockApi();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn((url, init) => {
      if (String(url).split("?")[0] === "/api/scenarios") return Promise.resolve(ok({ scenarios: postMode.mock.calls.length ? REAL_SCEN : SCEN_MOCK, mode: postMode.mock.calls.length ? "real" : "mock" }));
      if (String(url).split("?")[0] === "/api/diagram") return Promise.resolve(ok({ ...DIAGRAM, title: postMode.mock.calls.length ? "Real diagram" : "Mock diagram" }));
      return originalFetch(url, init);
    });
    try {
      render(<App />);
      await ready();
      fireEvent.click(screen.getByTestId("mode-modal-ok"));
      await type("Show my trip");
      await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
      window.location.hash = "#scenarios";
      await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept-real"));
      expect(screen.getByRole("region", { name: "Real diagram" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /^Run$/ }));
      await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url, init]) => String(url) === "/api/runs" && init?.method === "POST").length).toBe(2));
      const second = globalThis.fetch.mock.calls.filter(([url, init]) => String(url) === "/api/runs" && init?.method === "POST")[1];
      expect(JSON.parse(second[1].body)).toMatchObject({ scenarioId: "form-accept-real" });
    } finally { globalThis.fetch = originalFetch; }
  });

  it("blocked session storage cannot put the mode modal over the Agent's parked form", async () => {
    queue.runs = [PARKED("same-id")];
    mockApi();
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      render(<App />);
      await ready();
      await type("Show my trip");
      await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
      await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
      const num = screen.getByRole("spinbutton");
      // The shared modal also remembers failed writes for this page load. Chromium's browser
      // proof exercises this same case; that fallback is intentional, not a lab-local rewrite.
      expect(screen.queryByTestId("mode-modal")).toBeNull();
      expect(document.activeElement).not.toHaveAttribute("data-testid", "mode-modal-ok");
      fireEvent.change(num, { target: { value: "4" } });
      expect(screen.queryByTestId("mode-modal")).toBeNull();
    } finally { blocked.mockRestore(); }
  });

  it("MCP messages are never fabricated into Ping policy decisions", async () => {
    queue.runs = [PARKED("same-id")];
    queue.respond = [DONE("same-id")];
    mockApi();
    render(<App />);
    await readyDetails();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    expect(document.body).not.toHaveTextContent("policy-check");
    expect(screen.queryByText(/Ping checked this run/)).toBeNull();
    const num = screen.getByRole("spinbutton");
    fireEvent.change(num, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0));
    expect(screen.queryByText(/Ping checked this run/)).toBeNull();
    const hops = hopsOf(DONE("same-id"));
    expect(hops.findLast((hop) => hop.narrative === "Response").spec.why).toContain("The MCP server is the local responder; the MCP client is the local receiver");
    expect(document.body).toHaveTextContent("MCP tool");
    const { container, unmount } = render(<ActorCard actorId="mcp" hops={hops} />);
    expect(screen.getByTestId("actor-card")).toHaveTextContent(/tool.*checks|checks.*tool/i);
    unmount();
  });
});

describe("Real-mode rendering uses the recorded wire, never the Mock adapter", () => {
  it("source-real hops stay real through all five evidence views and the step detail", async () => {
    const run = DONE("real-five-views");
    run.transcript.at(-1).json.result.content[0].text = "Booked 4 traveler(s) on PGA101 with access_token=eyJhbGciOiJub25lIn0.eyJzdWIiOiJhYmNkZWYifQ.signature";
    queue.scenarios = REAL_SCEN;
    queue.runs = [run];
    mockApi();
    render(<AgentRunTab />);
    await readyDetails();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED"));
    const hops = hopsOf(run);
    expect(hops.length).toBeGreaterThan(0);
    expect(hops.every((hop) => hop.source === "real" && hop.mock === false)).toBe(true);
    expect(JSON.stringify(hops)).not.toContain("eyJhbGciOiJub25lIn0.eyJzdWIiOiJhYmNkZWYifQ.signature");
    const expected = ["sequence", "reel", "topology", "tokens", "flow"];
    expect(screen.getByTestId("evidence-tabs")).toHaveTextContent("SequenceMovie reelTopologyTokensFlow");
    for (const view of expected) {
      fireEvent.click(screen.getByTestId(`evtab-${view}`));
      expect(screen.getByTestId(`evtab-${view}`)).toHaveAttribute("aria-pressed", "true");
    }
    fireEvent.click(screen.getByTestId("evtab-sequence"));
    const rows = [...document.querySelectorAll(".sq-row")];
    expect(rows.length).toBe(hops.length);
    fireEvent.click(rows.at(-1));
    expect(screen.getByTestId("step-detail")).toHaveTextContent("Real");
    expect(screen.getByTestId("toggle-run-record")).toHaveAttribute("aria-pressed", "false");
    // Real-specific evidence leaves the run if the Real adapter/branch is removed.
    expect(hopsOf({ ...run, source: "mock", transcript: [] }).every((hop) => hop.source === "real")).toBe(false);
  });
});

describe("faithful MCP evidence", () => {
  it("keeps the real SDK response and never renders an invented HTTP 200 for a refusal", () => {
    const run = { ...DONE("refused"), outcome: "No booking made: the person declined." };
    run.transcript.at(-1).json = { id: 1, result: { isError: true, content: [{ type: "text", text: run.outcome }] } };
    const hops = hopsOf(run);
    expect(hops.findLast((hop) => hop.narrative === "Response").request.text).toContain("declined");
    for (const hop of hops) {
      // The final summary is not enriched; protocol hops normalize no response body to {}.
      expect(hop.response ?? {}).toEqual({});
      expect(hop).not.toHaveProperty("response.status");
    }
    const { container, unmount } = render(<SequenceView hops={hops} shown={hops} />);
    expect(container).not.toHaveTextContent(/200 OK|\b200\b/);
    expect(container).toHaveTextContent(/denied/i);
    unmount();
  });

  it.each([
    ["decline", "No booking made: the person declined.", { result: { isError: true, content: [{ type: "text", text: "No booking made: the person declined." }] } }, "DENY", "deny"],
    ["cancel", "Dismissed without a choice: nothing booked. Will ask again later.", { result: { isError: true, content: [{ type: "text", text: "Dismissed without a choice: nothing booked. Will ask again later." }] } }, "DENY", "deny"],
    ["wire failure", "The call failed on the real wire: SDK timeout", { error: { message: "SDK timeout" } }, "ERROR", "error"],
  ])("chat and every evidence verdict agree on a %s", async (_name, outcome, response, chatOutcome, verdict) => {
    queue.runs = [PARKED(_name)];
    queue.scenarios = REAL_SCEN;
    const run = { ...DONE(_name), outcome };
    if (["decline", "cancel"].includes(_name)) {
      run.transcript.find((m) => m.dir === "person").json.action = _name;
      run.transcript.find((m) => m.dir === "client→server" && m.kind === "response").json.result.action = _name;
    } else {
      // An immediate wire failure never recorded the person's acceptance or an accept reply.
      run.transcript = run.transcript.filter((m) => ![6, 7].includes(m.n));
    }
    run.transcript[run.transcript.length - 1] = { ...run.transcript.at(-1), kind: response.error ? "error" : "response", json: { id: 1, ...response } };
    queue.respond = [run];
    mockApi();
    const unmountApp = render(<AgentRunTab />).unmount;
    await readyDetails();
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /^Decline$/ }));
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent(outcome));
    expect(outcomeOf(run)).toMatchObject({ outcome: chatOutcome, verdict });
    expect(replyOf(run).outcome).toBe(chatOutcome);
    expect(screen.getByTestId("turn")).toHaveTextContent(chatOutcome);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent(chatOutcome === "DENY" ? "REFUSED" : chatOutcome === "ERROR" ? "ERROR" : "DONE");
    const rows = await waitFor(() => {
      const found = [...document.querySelectorAll(".sq-row")].map((row) => row.dataset.verdict);
      expect(found.length).toBe(hopsOf(run).length);
      return found;
    });
    const hops = hopsOf(run);
    expect(hops.filter((hop) => hop.narrative === "Response").at(-1).verdict).toBe(verdict);
    expect(hops.find((hop) => hop.title === "The answer").verdict).toBe(verdict);
    expect(rows).toEqual(hops.map((hop) => hop.verdict));
    expect(rows.at(-2)).toBe(verdict);
    expect(rows.at(-1)).toBe(verdict);
    expect(rows).not.toContain("allow");
    // ok means this earlier setup exchange completed (done/Sent), not an overall permit.
    // Only the recorded refusal/failure, its completion and the answer inherit the run outcome.
    const expected = _name === "wire failure"
      ? [[1, "ok"], [2, "ok"], [3, "ok"], [4, "ok"], [5, "ok"], [8, "error"], [9, "error"]]
      : [[1, "ok"], [2, "ok"], [3, "ok"], [4, "ok"], [5, "ok"], [7, verdict], [8, verdict], [9, verdict]];
    expect(hops.map((hop) => [hop.n, hop.verdict])).toEqual(expected);
    expect(new Set(hops.map((hop) => hop.n)).size).toBe(hops.length);
    expect(hops.filter((hop) => hop.narrative === "Response").map((hop) => hop.verdict)).toEqual(_name === "wire failure" ? ["ok", "error"] : ["ok", "deny", "deny"]);
    unmountApp();
  });

  it("a tool's isError result and cancellation are failures or refusals, never successful steps", () => {
    const run = DONE("tool-error");
    run.outcome = "The server could not store the key.";
    run.transcript.at(-1).json = { id: 1, result: { isError: true, content: [{ type: "text", text: run.outcome }] } };
    expect(outcomeOf(run).outcome).toBe("ERROR");
    expect(hopsOf(run).filter((hop) => ["Response", "The answer"].includes(hop.narrative)).map((hop) => hop.verdict)).toEqual(["ok", "ok", "error", "error"]);
    expect(hopsOf(run).every((hop) => ["agent", "mcp", "page"].includes(hop.from) && ["agent", "mcp", "page"].includes(hop.to))).toBe(true);
    expect(hopsOf(run).every((hop) => !hop.fact.includes("{from}") && !hop.spec?.why?.includes("{from}"))).toBe(true);
    expect(hopsOf(run).filter((hop) => hop.narrative === "Response").at(-1).spec.why).toContain("The MCP server is the local responder; the MCP client is the local receiver");
  });

  it.each(["decline", "cancel"])("a leaky-URL %s uses the recorded MCP action, never PERMIT", (action) => {
    const run = { ...DONE(`leaky-${action}`), outcome: `Client replied: ${action}. The URL carried a credential and a token.` };
    run.transcript.find((m) => m.dir === "client→server" && m.kind === "response").json.result.action = action;
    expect(outcomeOf(run)).toMatchObject({ outcome: "DENY", verdict: "deny" });
    expect(hopsOf(run).at(-2).verdict).toBe("deny");
    expect(hopsOf(run).at(-1).verdict).toBe("deny");
  });

  it.each([
    ["outcome", (run) => { run.outcome = null; }],
    ["terminal response", (run) => { run.transcript = run.transcript.filter((m) => m.n !== 8); }],
    ["initialization response only", (run) => { run.transcript = run.transcript.filter((m) => m.n < 5); }],
    ["malformed response payload", (run) => { run.transcript.at(-1).json = { jsonrpc: "2.0", id: 1 }; }],
    ["mis-correlated response ID", (run) => { run.transcript.at(-1).json.id = 2; }],
  ])("a completed run with a missing or malformed %s is an error, not an empty success", (_missing, damage) => {
    const run = DONE(`malformed-${_missing}`);
    damage(run);
    expect(outcomeOf(run)).toMatchObject({ outcome: "ERROR", verdict: "error" });
    expect(replyOf(run)).toMatchObject({ outcome: "ERROR", who: "Lab server" });
    const hops = hopsOf(run);
    expect(hops.at(-1)).toMatchObject({ title: "The answer", verdict: "error" });
    expect(hops.find((hop) => hop.n === 8)?.verdict ?? "error").toBe("error");
    expect(hops.find((hop) => hop.n === 2)).toMatchObject({ verdict: "ok" });
  });

  it("a completed run without a tool call does not blame its earlier setup response", () => {
    const run = DONE("no-tool-call");
    run.transcript = run.transcript.filter((m) => m.n < 5);
    run.outcome = "No tool result can be claimed without a call.";
    const hops = hopsOf(run);
    expect(outcomeOf(run).verdict).toBe("error");
    expect(hops.find((hop) => hop.n === 2).verdict).toBe("ok");
    expect(hops.every((hop) => hop.n !== 4 || hop.verdict === "ok")).toBe(true);
    expect(hops.at(-1)).toMatchObject({ title: "The answer", verdict: "error" });
  });

  it("a failed elicitation response clears the parked run's successful-looking evidence", async () => {
    queue.runs = [PARKED("parked")];
    queue.respond = [new Error("Response transport unavailable")];
    mockApi();
    render(<AgentRunTab />);
    await readyDetails();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    expect(screen.getByTestId("evidence-count")).not.toHaveTextContent("nothing run yet");
    fireEvent.click(screen.getByRole("button", { name: /^Decline$/ }));
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Response transport unavailable"));
    // No post-answer run was recorded; the chat reports the transport error, not an evidence verdict.
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
    expect(document.querySelectorAll(".sq-row")).toHaveLength(0);
    expect(screen.queryByTestId("chat-elicit")).toBeNull();
  });

  it("the answer hop number is unique after skipped person and browser records", () => {
    const run = DONE("numbered");
    run.transcript.push({ n: 8, dir: "person", kind: "ui", json: { action: "accept" } }, { n: 9, dir: "browser", kind: "browser", json: null });
    const hops = hopsOf(run);
    expect(hops.at(-1).title).toBe("The answer");
    expect(new Set(hops.map((hop) => hop.n)).size).toBe(hops.length);
    expect(hops.at(-1).n).toBeGreaterThan(Math.max(...run.transcript.map((m) => m.n)));
  });

  it("labels every Real SDK hop as real in the Run Record", () => {
    const hops = hopsOf(DONE("provenance"));
    expect(hops.length).toBeGreaterThan(0);
    expect(hops.every((hop) => hop.source === "real" && hop.mock === false)).toBe(true);
  });

  it("redacts URL userinfo in saved run evidence as well as on screen", () => {
    const run = DONE("leaky-url");
    const secret = "https://alice:hunter2@mcp.example/files?access_token=eyJ.mock.token";
    run.transcript.at(-1).json.result.content[0].text = `URL: ${secret}`;
    run.outcome = `The tool returned ${secret}`;
    const hops = hopsOf(run);
    const saved = runToJson({ hops, turns: [replyOf(run)] });
    expect(saved).not.toContain("hunter2");
    expect(saved).toContain("alice:<hidden>@mcp.example");
    expect(saved).not.toContain("eyJ.mock.token");
    expect(JSON.stringify(hops)).toContain("alice:<hidden>@mcp.example");
  });

  it("a later transport failure clears the previous run's successful evidence", async () => {
    queue.runs = [DONE("first"), new Error("Transport unavailable")];
    mockApi();
    render(<AgentRunTab />);
    await readyDetails();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4"));
    expect(screen.getByTestId("evidence-column")).toHaveTextContent("Booked 4");
    await type("Show my trip");
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").at(-1)).toHaveTextContent("Transport unavailable"));
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
    expect(screen.getByTestId("evidence-column")).not.toHaveTextContent("Booked 4");
    expect(document.querySelectorAll(".sq-row")).toHaveLength(0);
  });
});

describe("promptOf and caseFor (pure, pinned)", () => {
  it("promptOf words the three real scenarios in the visitor's voice", () => {
    expect(promptOf({ id: "form-accept-real" })).toMatch(/show my trip/i);
    expect(promptOf({ id: "url-create-real" })).toMatch(/store my api key/i);
    expect(promptOf({ id: "bad-leaky-url-real" })).toMatch(/replay that credential/i);
  });
  it("caseFor maps typed text to the real scenario ids; unknown and ambiguous return null", () => {
    expect(caseFor("can you show my trip?")).toBe("form-accept-real");
    expect(caseFor("store my api key")).toBe("url-create-real");
    expect(caseFor("replay that credential an hour later")).toBe("bad-leaky-url-real");
    expect(caseFor("Ask me for my password in a form")).toBe("bad-password-real");
    expect(caseFor("Ask for URL mode with a form-only client")).toBe("form-only-refusal-real");
    expect(caseFor("tell me a joke")).toBeNull();
  });
});
