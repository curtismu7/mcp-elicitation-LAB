// Chat-first conversion (docs/specs/2026-12-05-chat-first-conversion.md): criterion-21 tests,
// written first. The chat opens as the landing view over the real SDK wire; the 19 teaching
// scenarios stay on the Scenarios tab. The person answers the real elicitation inside the chat.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import App from "../App.jsx";
import AgentRunTab, { promptOf, caseFor, hopsOf } from "../AgentRunTab.jsx";
import { AIRLINE } from "../brand/airlineBrand.js";
import { postMode } from "../api.js";

vi.mock("../api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, postMode: vi.fn(async (source) => ({ source, realAvailable: true })), resetServer: vi.fn(async () => ({ reset: true })) };
});

const REAL_SCEN = [
  { id: "form-accept-real", group: "Form mode", title: "Real wire: form, the person accepts", blurb: "b", tool: "t", autopilot: "accept", spec: [], expectedFindings: [] },
];
const INFO = { mode: "mock", source: "mock", realAvailable: true, realReason: null, real: { kind: "in-process SDK wire", scenarios: [] }, modes: ["mock", "real"], live: { available: false, reason: "x" }, simulated: true, gatewayCheck: { available: false, reason: "owner-gated" } };
const DIAGRAM = { schema: "diagram-studio/1", id: "elicitation-actors", title: "t", lede: "l", groups: {}, nodes: [], edges: [] };
const SPEC = { protocol: "2025-11-25", pages: [], notRead: [], draftDifferences: [], findings: {} };
const TALK = [];
const SCEN_MOCK = [
  { id: "form-accept", group: "Form mode", title: "Form: the person accepts", blurb: "b", tool: "t", autopilot: "accept", spec: [], expectedFindings: [] },
];

// A parked real run: the run started, the real elicitation/create arrived, the person must answer.
const PARKED = (id = "r1") => ({
  id, scenarioId: "form-accept-real", status: "awaiting_user", user: "alice", source: "real",
  traceId: "a".repeat(32), startedAt: new Date().toISOString(), findings: [], flags: {},
  caps: { form: {}, url: {} },
  pending: { kind: "form", mode: "form", server: { name: "Example Concierge MCP (real SDK)", version: "0.1.0" }, message: "A few details to book Harbour Grill.", buttons: ["accept", "decline", "cancel"], errors: null,
    fields: [{ name: "partySize", label: "Party size", kind: "number", required: true, default: 2, min: 1, max: 12, description: null, options: null, format: null }],
    requestedSchema: { type: "object", properties: { partySize: { type: "integer", title: "Party size" } }, required: ["partySize"] },
    compliance: [{ level: "MUST", text: "Shows which server is asking." }] },
  transcript: [
    { n: 1, dir: "client→server", kind: "request", method: "initialize", json: { method: "initialize" }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
    { n: 2, dir: "server→client", kind: "request", method: "elicitation/create", json: { method: "elicitation/create", params: { mode: "form", message: "A few details" } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
  ],
  outcome: null,
});
const DONE = (id = "r2") => {
  const p = PARKED(id);
  return { ...p, id, status: "done", pending: null,
    transcript: [...p.transcript,
      { n: 3, dir: "client→server", kind: "response", json: { result: { action: "accept", content: { partySize: 4 } } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
      { n: 4, dir: "server→client", kind: "response", json: { result: { content: [{ type: "text", text: "Booked 4 at Harbour Grill." }] } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" }],
    outcome: "Booked 4 at Harbour Grill. Real SDK wire." };
};

let queue = [];
let calls = [];
function mockApi() {
  calls = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    const clean = String(url).split("?")[0];
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: clean, body });
    if (clean === "/api/info") return ok({ ...INFO, source: body?.source ?? "mock", mode: body?.source ?? "mock" });
    if (clean === "/api/scenarios") return ok({ scenarios: queue.scenarios ?? SCEN_MOCK, mode: "mock" });
    if (clean === "/api/spec") return ok(SPEC);
    if (clean === "/api/talk-track") return ok({ talkTrack: TALK });
    if (clean === "/api/diagram") return ok(DIAGRAM);
    if (clean === "/api/shelf") return ok({ shelfUrl: null });
    if (clean === "/api/mode") return ok({ source: body?.source ?? "mock", realAvailable: true });
    if (clean === "/api/runs") {
      const r = queue.runs?.shift();
      return r ? ok(r) : ok(DONE());
    }
    if (clean.startsWith("/api/runs/") && clean.endsWith("/respond")) {
      const r = queue.respond?.shift();
      return r ? ok(r) : ok(DONE());
    }
    if (clean === "/api/reset") return ok({ reset: true });
    return ok({});
  });
  return calls;
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const ready = () => waitFor(() => expect(screen.getByTestId("composer-input")).toBeInTheDocument());
const type = async (text) => {
  const box = screen.getByTestId("composer-input");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest("form") ?? box);
};

beforeEach(() => { queue = {}; window.location.hash = "#agent"; try { sessionStorage.clear(); } catch { /* n/a */ } });

describe("chat-first: the agent is the landing view (criterion 21)", () => {
  it("criterion 1: empty hash opens Agent run; Scenarios keeps the teaching page; #scenario-* lands on Scenarios", async () => {
    queue.scenarios = SCEN_MOCK;
    mockApi();
    window.location.hash = "";
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("composer-input")).toBeInTheDocument());
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    window.location.hash = "#scenario-form-accept";
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept"));
    expect(screen.queryByTestId("composer-input")).toBeNull(); // the scenarios page has no chat composer
  });

  it("criterion 2: greeting, composer, no Run button, three prompts as chips", async () => {
    mockApi();
    render(<App />);
    await ready();
    expect(screen.getAllByText(/passenger-chat-agent/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(new RegExp(AIRLINE.name)).length).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent("AirGuard");
    expect(screen.getByTestId("composer-send")).toBeInTheDocument();
    for (const view of ["sequence", "reel", "topology", "tokens", "flow"]) expect(screen.getByTestId(`evtab-${view}`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^run\b/i })).toBeNull();
    for (const words of ["Show my trip", "Store my API key", "Replay that credential"]) {
      expect(screen.getAllByText(new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")).length).toBeGreaterThan(0);
    }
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
    expect(screen.getAllByText(/A few details to book Harbour Grill/i).length).toBeGreaterThan(0);
    // answer it
    const num = screen.getByRole("spinbutton");
    fireEvent.change(num, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => { if (!screen.queryByTestId("turn-answer-text")) throw new Error("pending"); }, { timeout: 3000 }).catch(() => {});
    expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("turn-answer-text")[0]).toHaveTextContent(/Booked 4 at Harbour Grill/);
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
    expect(screen.getByTestId("mode")).toHaveTextContent("MOCK");
    expect(globalThis.fetch.mock.calls.filter(([url]) => String(url) === "/api/runs")).toHaveLength(0);
    acknowledge({ source: "real", realAvailable: true });
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByTestId("mode")).toHaveTextContent("REAL");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("a Real schema re-prompt keeps the turn working, then its completion shows the answer", async () => {
    const retry = { ...PARKED("same-id"), pending: { ...PARKED("same-id").pending, errors: { date: "Required" } } };
    queue.runs = [PARKED("same-id")];
    queue.respond = [retry, DONE("same-id")];
    mockApi();
    render(<App />);
    await ready();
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
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 at Harbour Grill"));
    expect(screen.queryByTestId("chat-elicit")).toBeNull();
  });

  it("criterion 4: a decline ends the run honestly (never PERMIT)", async () => {
    const declined = { ...DONE("same-id"), outcome: "No booking made: the person declined.", status: "done", pending: null };
    queue.runs = [PARKED("same-id")];
    queue.respond = [declined];
    mockApi();
    render(<App />);
    await ready();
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
    await ready();
    await type("what is the weather in Denver");
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0));
    expect(calls.some((c) => c.url === "/api/runs")).toBe(false);
  });

  it("criterion 7: Reset empties the chat", async () => {
    queue.runs = [PARKED("reset-id")];
    queue.respond = [DONE("reset-id")];
    mockApi();
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await type("Show my trip");
    await waitFor(() => expect(document.querySelector('[data-testid="chat-elicit"]')).toBeInTheDocument());
    const num = screen.getByRole("spinbutton");
    fireEvent.change(num, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").length).toBeGreaterThan(0));
    // the header Reset: the lab clears the workspace and bumps the key the chat watches
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("turn")).toBeNull());
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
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
      await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url]) => String(url) === "/api/runs").length).toBe(2));
      const second = globalThis.fetch.mock.calls.filter(([url]) => String(url) === "/api/runs")[1];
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
      await waitFor(() => expect(screen.getByTestId("mode")).toHaveTextContent("REAL"));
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
    await ready();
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
    expect(screen.getAllByText("MCP client").length).toBeGreaterThan(0);
    expect(screen.getAllByText("MCP server").length).toBeGreaterThan(0);
  });
});

describe("faithful MCP evidence", () => {
  it("keeps the real SDK response and never invents HTTP 200 for an outcome or a refusal", () => {
    for (const run of [DONE("done"), { ...DONE("refused"), outcome: "No booking made: the person declined." }]) {
      const hops = hopsOf(run);
      const response = hops.findLast((hop) => hop.title === "Response");
      const answer = hops.find((hop) => hop.title === "The answer");
      expect(response.request.text).toContain("Booked 4");
      expect(response.response).toBeNull();
      expect(answer.request.text).toContain(run.outcome);
      expect(answer.response).toBeNull();
      expect(answer).not.toHaveProperty("response.status");
      expect(document.body).not.toHaveTextContent("200 OK");
    }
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
    expect(caseFor("tell me a joke")).toBeNull();
  });
});
