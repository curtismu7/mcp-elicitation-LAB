import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within, act } from "@testing-library/react";
import App, { MOCK_LINE } from "./App.jsx";
import { buildGraph, linkOf } from "./FlowDiagram.jsx";
import { forgetWorkspace, workspaceId } from "./workspace.js";
import { setJsonView } from "./components/JsonPane.jsx";

// React Flow measures the DOM, which jsdom does not have: a small stand-in that keeps real node state, so a drag (a click on a box moves it +50)
// and Reset can be tested. The real library is exercised in the browser check.
vi.mock("@xyflow/react", async () => {
  const React = await import("react");
  const move = (cur, changes) => cur.map((n) => { const c = changes.find((x) => x.id === n.id); return c ? { ...n, position: c.position } : n; });
  return {
    Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" }, MarkerType: { ArrowClosed: "arrowclosed" },
    Handle: () => null, Background: () => null, Controls: () => null, ReactFlowProvider: ({ children }) => children, useReactFlow: () => ({ fitView: () => {} }),
    useNodesState: (init) => { const [nodes, setNodes] = React.useState(init); return [nodes, setNodes, (changes) => setNodes((cur) => move(cur, changes))]; },
    useEdgesState: (init) => { const [edges, setEdges] = React.useState(init); return [edges, setEdges, () => {}]; },
    ReactFlow: ({ nodes, edges, onNodesChange }) => (
      <div data-testid="rf">
        {nodes.map((n) => <button key={n.id} type="button" data-testid={`node-${n.id}`} data-x={n.position.x} data-color={n.data.color} onClick={() => onNodesChange([{ id: n.id, position: { x: n.position.x + 50, y: n.position.y } }])}>{n.data.label}</button>)}
        {edges.map((e) => <span key={e.id} data-testid={`edge-${e.id}`} data-class={e.className}>{e.label}</span>)}
      </div>
    ),
  };
});
// The Form | JSON choice is shared module state: every test starts on Form and says which view it reads.
beforeEach(() => { setJsonView("form"); });
afterEach(() => { cleanup(); window.location.hash = ""; });

const SCEN = [
  { id: "form-accept", group: "Form mode", title: "Form: accept", blurb: "b1", tool: "t", spec: ["Form Mode"], expectedFindings: [] },
  { id: "bad-idn-http", group: "Server breaks a rule", title: "Look-alike host", blurb: "b2", tool: "t", spec: ["Safe URL Handling"], expectedFindings: ["url-not-https", "url-punycode"] },
];
const SPEC = { protocol: "2025-11-25", read: "2026-10-22", pages: [{ id: "2025-11-25", url: "https://x.example/a", status: "read in full" }], notRead: ["basic/authorization"], draftDifferences: ["No -32042 in the draft."], findings: {} };
const REASON = "Live mode is not available in this lab. Reason for the test.";
const INFO = { mode: "mock", source: "mock", realAvailable: true, realReason: null, real: { kind: "in-process SDK wire", scenarios: [] }, modes: ["mock", "real"], live: { available: false, reason: REASON }, simulated: true, gatewayCheck: { available: false, reason: "owner-gated" } };
const DIAGRAM = {
  schema: "diagram-studio/1", id: "elicitation-actors", title: "Who talks to whom",
  groups: { person: { label: "p", color: "dark" }, client: { label: "c", color: "blue" }, server: { label: "s", color: "red" }, browser: { label: "b", color: "grey" } },
  nodes: [{ id: "person", label: "Person", group: "person", x: 0, y: 40 }, { id: "client", label: "Client (mock)", group: "client", x: 190, y: 40 }, { id: "server", label: "Server (mock)", group: "server", x: 380, y: 40 }, { id: "browser", label: "Browser", group: "browser", x: 190, y: 190 }],
  edges: [{ source: "person", target: "client", label: "choice", dashed: true }, { source: "client", target: "server", label: "JSON-RPC", dashed: true }, { source: "client", target: "browser", label: "opens URL", dashed: true }, { source: "browser", target: "server", label: "server page", dashed: true }],
};
const TALK = [
  { id: "t-form", title: "Form note", for: ["Form mode"], say: "Say this about forms." },
  { id: "t-rule", title: "Rule note", for: ["Server breaks a rule"], say: "Say this about broken rules." },
  { id: "t-none", title: "Honesty note", for: [], say: "Say this about what is simulated." },
];
const T = (n, dir, kind, extra = {}) => ({ n, dir, kind, json: null, traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01`, ...extra });
const FORM_PENDING = { kind: "form", mode: "form", server: { name: "Example MCP", version: "1" }, message: "A few details", buttons: ["accept", "decline", "cancel"], errors: null,
  fields: [{ name: "travelers", label: "Travelers", kind: "number", required: true, default: 2, min: 1, max: 12, description: null, options: null, format: null }, { name: "date", label: "Date", kind: "string", required: true, format: "date", default: null, description: null, options: null }],
  compliance: [{ level: "MUST", text: "Shows which server is asking." }] };
const URL_PENDING = { kind: "url", mode: "url", server: { name: "Example MCP", version: "1" }, message: "Sign in", buttons: ["accept", "decline", "cancel"], errors: null, elicitationId: "e1",
  url: { full: "http://xn--exmple-cua.mcp.example/login", valid: true, scheme: "http", host: "xn--exmple-cua.mcp.example", subdomain: "xn--exmple-cua", apex: "mcp.example", warnings: ["The host uses Punycode or non-ASCII characters: it may imitate another site.", "The URL is not HTTPS."] },
  compliance: [{ level: "MUST NOT", text: "Opens nothing without your explicit consent." }] };

function mockApi({ runs = [], gate = null } = {}) {
  const queue = [...runs]; const calls = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null, headers: init?.headers ?? {} });
    const clean = url.split("?")[0];
    if (clean === "/api/mode") { // the server switches the workspace mode (mock | real both succeed)
      return { ok: true, status: 200, json: async () => ({ source: calls[calls.length - 1].body?.source ?? "mock", realAvailable: true }) };
    }
    if (clean === "/api/gateway-check") return { ok: false, status: 409, json: async () => ({ error: "mock_mode", message: "owner-gated" }) };
    const body = clean === "/api/shelf" ? { shelfUrl: null } : clean === "/api/scenarios" ? { scenarios: SCEN } : clean === "/api/spec" ? SPEC : clean === "/api/info" ? INFO : clean === "/api/diagram" ? DIAGRAM : clean === "/api/talk-track" ? { talkTrack: TALK } : clean === "/api/reset" ? { reset: true } : queue.shift();
    if (gate && (clean === "/api/runs" || clean.includes("/respond"))) await gate; // a run stays in flight until the test opens the gate
    return { ok: true, status: 200, json: async () => body };
  });
  return calls;
}
const base = { id: "r1", scenarioId: "form-accept", user: "alice", caps: { form: {}, url: {} }, traceId: "a".repeat(32), findings: [], flags: {}, outcome: null };
// The Scenario label renders before getScenarios() resolves, so wait for the scenarios themselves (the options exist only after the fetch).
// The chat is the landing view; the scenario tests navigate to the Scenarios tab (the old page) first.
const ready = () => waitFor(async () => { window.location.hash = "#scenarios"; expect(screen.getByLabelText("Scenario")).toBeInTheDocument(); expect(screen.getByRole("option", { name: "Form: accept" })).toBeInTheDocument(); });
// The Privilege gateway card's retry button ("Run the gateway check") also matches the Run verb; the scenario run button is inside the Run controls.
const runButton = () => within(screen.getByRole("region", { name: "Run controls" })).getByRole("button", { name: /^(Run|Running)/ });

describe("App", () => {
  it("opens on the chat (Agent run) as the landing view; the MOCK modal names the mode; the scenario page keeps talk track and spec basis", async () => {
    mockApi();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("composer-input")).toBeInTheDocument());
    expect(screen.getByTestId("composer-input").tagName).toBe("TEXTAREA");
    const heading = screen.getByRole("heading", { name: "MCP elicitation, from request to answer" });
    const explanation = screen.getByTestId("console-view").querySelector(".console-summary");
    expect(heading.compareDocumentPosition(explanation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(explanation).toHaveTextContent("Elicitation means the MCP server can pause a tool call to ask you for missing details or an out-of-band interaction");
    expect(explanation).toHaveTextContent("can pause a tool call");
    expect(explanation).toHaveTextContent("form mode");
    expect(explanation).toHaveTextContent("URL mode");
    expect(explanation).toHaveTextContent("accept, decline or cancel");
    expect(explanation).toHaveTextContent("the same tool call can continue");
    expect(explanation.compareDocumentPosition(screen.getByTestId("agent-column")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(document.querySelector("header.shell-bar")).queryByText("How the agent works")).toBeNull();
    expect(screen.getByTestId("mode-modal")).toHaveAttribute("data-mode", "mock");
    expect(screen.getByTestId("mode-modal")).toHaveTextContent(/MOCK mode, simulated/);
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    // The visible phone navigation uses the same route as an address-bar hash.
    fireEvent.click(screen.getByTestId("menu-button"));
    fireEvent.click(screen.getByTestId("sheet-nav-scenarios"));
    expect(screen.queryByTestId("menu-sheet")).toBeNull();
    expect(screen.getByRole("link", { name: "Scenarios", current: "page" })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("menu-button"));
    fireEvent.click(screen.getByTestId("sheet-nav-agent"));
    expect(screen.getByTestId("console-view")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Scenarios", exact: true }));
    // the Scenarios tab keeps the teaching page: grouped scenarios, talk track, spec basis
    expect(await screen.findByRole("group", { name: "Server breaks a rule" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/Spec basis/)).toBeInTheDocument());
    expect(screen.getAllByText(/UNVERIFIED/).length).toBeGreaterThanOrEqual(1);
    await waitFor(() => expect(within(screen.getByTestId("talk-track")).getAllByRole("heading", { level: 3 })).toHaveLength(3));
    expect(screen.getByRole("main")).toBeInTheDocument();
  });

  it("selects the scenario named in the URL hash (the content pack links to it)", async () => {
    mockApi();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("composer-input")).toBeInTheDocument());
    window.location.hash = "#scenario-bad-idn-http";
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText("Scenario")).toHaveValue("bad-idn-http"));
  });

  it("the Mode control is in the header: Mock is on, and Real is offered (the real wire is available)", async () => {
    mockApi();
    render(<App />);
    await ready();
    expect(within(document.querySelector("header.shell-bar")).getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    const real = screen.getByTestId("mode-real");
    expect(real).toHaveAttribute("aria-disabled", "false"); // the in-process real wire needs no settings
  });
  it("a same-session reload does not show the modal again", async () => {
    mockApi();
    const first = render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    first.unmount();
    render(<App />);
    await ready();
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("choosing Real switches the workspace mode: POST /api/mode, the badge flips, scenarios reload, no modal pop over the session", async () => {
    const calls = mockApi({ runs: [] });
    const REAL_SCEN = [{ id: "form-accept-real", group: "Form mode", title: "Real wire: form, the person accepts", blurb: "b3", tool: "t", spec: ["Form Mode"], expectedFindings: [] }];
    let source = "mock";
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    globalThis.fetch = vi.fn(async (url, init) => {
      const clean = String(url).split("?")[0];
      calls.push({ url: clean, body: init?.body ? JSON.parse(init.body) : null });
      if (clean === "/api/mode") { source = init?.body ? JSON.parse(init.body).source : source; return { ok: true, status: 200, json: async () => ({ source, realAvailable: true }) }; }
      if (clean === "/api/scenarios") return { ok: true, status: 200, json: async () => ({ scenarios: source === "real" ? REAL_SCEN : SCEN }) };
      if (clean === "/api/info") return { ok: true, status: 200, json: async () => INFO };
      if (clean === "/api/shelf") return { ok: true, status: 200, json: async () => ({ shelfUrl: null }) };
      if (clean === "/api/spec") return { ok: true, status: 200, json: async () => SPEC };
      if (clean === "/api/diagram") return { ok: true, status: 200, json: async () => DIAGRAM };
      if (clean === "/api/talk-track") return { ok: true, status: 200, json: async () => ({ talkTrack: TALK }) };
      return { ok: true, status: 200, json: async () => ({}) };
    });
    fireEvent.click(screen.getByTestId("mode-real"));
    await waitFor(() => expect(calls.some(({ url, body }) => String(url).endsWith("/api/mode") && body?.source === "real")).toBe(true));
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    await waitFor(() => expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "false"));
    // the switch is its own announcement: the badge and the real scenario list, not a modal over the page
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    expect(await screen.findByText(/Real wire:/)).toBeInTheDocument(); // the real scenarios arrived
    expect(screen.queryByTestId("live-refusal")).not.toBeInTheDocument();
  });

  it("a mid-run switch to Real does not pop the mode modal over the running demo", async () => {
    const calls = mockApi({ runs: [] });
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    const parked = { ...base, status: "awaiting_user", pending: FORM_PENDING, transcript: [T(1, "client→server", "request", { method: "initialize" })] };
    globalThis.fetch = vi.fn(async (url, init) => {
      const clean = String(url).split("?")[0];
      calls.push({ url: clean, body: init?.body ? JSON.parse(init.body) : null });
      if (clean === "/api/runs") return { ok: true, status: 201, json: async () => parked };
      if (clean === "/api/info") return { ok: true, status: 200, json: async () => INFO };
      if (clean === "/api/shelf") return { ok: true, status: 200, json: async () => ({ shelfUrl: null }) };
      if (clean === "/api/scenarios") return { ok: true, status: 200, json: async () => ({ scenarios: SCEN }) };
      if (clean === "/api/spec") return { ok: true, status: 200, json: async () => SPEC };
      if (clean === "/api/diagram") return { ok: true, status: 200, json: async () => DIAGRAM };
      if (clean === "/api/talk-track") return { ok: true, status: 200, json: async () => ({ talkTrack: TALK }) };
      if (clean === "/api/mode") return { ok: true, status: 200, json: async () => ({ source: "real", realAvailable: true }) };
      return { ok: true, status: 200, json: async () => ({}) };
    });
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Client dialog" })).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("mode-real"));
    await waitFor(() => expect(calls.some(({ url, body }) => String(url).endsWith("/api/mode") && body?.source === "real")).toBe(true));
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("a form: shows the dialog with defaults, shows a blocked submit's error, then the outcome", async () => {
    const parked = { ...base, status: "awaiting_user", pending: FORM_PENDING, transcript: [T(1, "client→server", "request", { method: "initialize" })] };
    const blocked = { ...parked, pending: { ...FORM_PENDING, errors: { travelers: "At most 9" } }, transcript: [...parked.transcript, T(2, "client", "note", { note: "The client blocks sending." })] };
    const done = { ...base, status: "done", pending: null, outcome: "Booked 3 traveler(s) on PGA101", transcript: [T(1, "client→server", "request", { method: "initialize" }), T(2, "person", "ui", { note: "The person submits the form." })] };
    const calls = mockApi({ runs: [parked, blocked, done] });
    render(<App />);
    await ready();
    fireEvent.click(runButton());
    const dialog = await screen.findByRole("dialog", { name: "Client dialog" });
    expect(dialog).toHaveTextContent("Example MCP");
    expect(screen.getByLabelText(/Travelers/)).toHaveValue(2); // default pre-populated
    fireEvent.change(screen.getByLabelText(/Travelers/), { target: { value: "99" } });
    fireEvent.change(screen.getByLabelText(/Date/), { target: { value: "2026-12-24" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit/ }));
    await waitFor(() => expect(screen.getByText("At most 9")).toBeInTheDocument());
    expect(calls.find((c) => c.url.includes("/respond")).body).toEqual({ action: "accept", content: { travelers: 99, date: "2026-12-24" } });
    expect(screen.getByLabelText(/Travelers/)).toHaveValue(99); // what the person typed is kept, not reset to the default
    fireEvent.change(screen.getByLabelText(/Travelers/), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit/ }));
    await waitFor(() => expect(screen.getByTestId("outcome")).toHaveTextContent("Booked 3"));
    expect(screen.queryByRole("dialog", { name: "Client dialog" })).not.toBeInTheDocument();
  });

  it("a URL: shows the FULL url, the highlighted domain, warnings, and consent buttons; declining sends decline", async () => {
    const parked = { ...base, scenarioId: "bad-idn-http", status: "awaiting_user", pending: URL_PENDING, transcript: [T(1, "client→server", "request", { method: "initialize" })] };
    const done = { ...parked, status: "done", pending: null, outcome: "Client replied: decline.", findings: [{ id: "url-punycode", level: "SHOULD", who: "client", title: "Ambiguous or suspicious host (Punycode)", text: "t", cite: "2025-11-25 > Safe URL Handling (client rules)", detail: "Host xn--exmple-cua.mcp.example" }], transcript: parked.transcript };
    const calls = mockApi({ runs: [parked, done] });
    render(<App />);
    await ready();
    fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: "bad-idn-http" } });
    fireEvent.click(runButton());
    const dialog = await screen.findByRole("dialog", { name: "Client dialog" });
    expect(screen.getByLabelText("Full URL")).toHaveTextContent("http://xn--exmple-cua.mcp.example/login");
    expect(dialog).toHaveTextContent(/Domain:\s*xn--exmple-cua\.mcp\.example/);
    expect(screen.getAllByRole("alert").map((a) => a.textContent).join(" ")).toMatch(/Punycode.*not HTTPS/);
    expect(screen.getByRole("button", { name: /Open this URL/ })).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(calls.find((c) => c.url.includes("/respond")).body).toEqual({ action: "decline" }));
    await waitFor(() => expect(screen.getByLabelText("Findings")).toHaveTextContent(/Source: spec 2025-11-25 > Safe URL Handling/));
  });

  it("shows raw JSON-RPC for each message with its traceparent", async () => {
    setJsonView("raw");
    const done = { ...base, status: "done", pending: null, outcome: "ok", transcript: [T(1, "client→server", "request", { method: "initialize", json: { jsonrpc: "2.0", id: 0, method: "initialize" } })] };
    mockApi({ runs: [done] });
    render(<App />);
    await ready();
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByLabelText("Message 1")).toHaveTextContent('"method": "initialize"'));
    expect(screen.getByText(/traceparent 00-/)).toBeInTheDocument();
  });

  it("each message is a Form | JSON pane: Form first, the JSON button shows the exact JSON, the capabilities pane follows the same choice", async () => {
    const done = { ...base, status: "done", pending: null, outcome: "ok", transcript: [T(1, "client→server", "request", { method: "initialize", json: { jsonrpc: "2.0", id: 0, method: "initialize" } })] };
    mockApi({ runs: [done] });
    render(<App />);
    await ready();
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByLabelText("Message 1")).toBeInTheDocument());
    const msg = screen.getByLabelText("Message 1");
    expect(msg.tagName).not.toBe("PRE"); // Form view: a form, not JSON text
    expect(msg).toHaveTextContent("initialize");
    expect(msg).not.toHaveTextContent('"method"');
    const caps = screen.getByLabelText("Client capabilities");
    expect(caps).toHaveTextContent("elicitation");
    const group = screen.getByRole("group", { name: "Message 1 view" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Form", "JSON"]);
    fireEvent.click(within(group).getByRole("button", { name: "JSON" }));
    expect(screen.getByLabelText("Message 1").tagName).toBe("PRE");
    expect(screen.getByLabelText("Message 1")).toHaveTextContent('"method": "initialize"');
    expect(screen.getByLabelText("Client capabilities")).toHaveTextContent('"elicitation": {');
    expect(screen.getByLabelText("Client capabilities").tagName).toBe("PRE");
  });

  it("a client that declared nothing shows the plain sentence, not a JSON pane", async () => {
    const done = { ...base, caps: null, status: "done", pending: null, outcome: "ok", transcript: [T(1, "client→server", "request", { method: "initialize", json: { jsonrpc: "2.0", id: 0, method: "initialize" } })] };
    mockApi({ runs: [done] });
    render(<App />);
    await ready();
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByLabelText("Message 1")).toBeInTheDocument());
    expect(screen.getByText("no elicitation capability")).toBeInTheDocument();
    expect(screen.queryByLabelText("Client capabilities")).not.toBeInTheDocument();
  });
});

describe("Reset and the diagram", () => {
  it("Reset clears the run, tells the server, announces it, and puts dragged boxes back where the data says", async () => {
    const done = { ...base, status: "done", pending: null, outcome: "ok", transcript: [T(1, "client→server", "request", { method: "initialize", json: { jsonrpc: "2.0", id: 0, method: "initialize" } })] };
    const calls = mockApi({ runs: [done] });
    render(<App />);
    await ready();
    await waitFor(() => expect(screen.getByTestId("node-client")).toBeInTheDocument());
    expect(screen.getByTestId("node-client")).toHaveAttribute("data-x", "190");
    fireEvent.click(screen.getByTestId("node-client")); // drag +50
    expect(screen.getByTestId("node-client")).toHaveAttribute("data-x", "240");
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByLabelText("Protocol transcript")).toBeInTheDocument());
    expect(screen.getByTestId("node-client")).toHaveAttribute("data-x", "240"); // a new message keeps where the person put the box
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("node-client")).toHaveAttribute("data-x", "190"));
    expect(screen.queryByLabelText("Protocol transcript")).not.toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.url === "/api/reset")).toBe(true));
    await waitFor(() => expect(screen.getByText(/Reset: your workspace's runs are cleared/)).toBeInTheDocument());
    expect(calls.filter((c) => c.url === "/api/reset")).toHaveLength(1);
    expect(calls.find((c) => c.url === "/api/reset").headers["x-workspace"]).toBe(workspaceId());
  });

  it("reports a failed server reset without claiming the workspace was cleared", async () => {
    mockApi();
    const normal = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init) => String(url).split("?")[0] === "/api/reset"
      ? Promise.resolve({ ok: false, status: 503, json: async () => ({ message: "Reset unavailable" }) })
      : normal(url, init));
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("menu-button"));
    fireEvent.click(screen.getByTestId("sheet-reset"));
    await waitFor(() => expect(screen.getByText(/Reset failed on the server; the page was cleared/)).toBeInTheDocument());
    expect(screen.queryByText(/Reset: your workspace's runs are cleared/)).toBeNull();
  });

  it("discards a Scenarios run that resolves after Reset", async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const done = { ...base, status: "done", pending: null, outcome: "stale result", transcript: [T(1, "client→server", "request", { method: "initialize" })] };
    mockApi({ runs: [done], gate });
    render(<App />);
    await ready();
    fireEvent.click(runButton());
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByText(/Reset: your workspace's runs are cleared/)).toBeInTheDocument());
    release();
    await waitFor(() => expect(runButton()).toHaveTextContent("Run"));
    expect(screen.queryByLabelText("Protocol transcript")).toBeNull();
    expect(screen.queryByTestId("outcome")).toBeNull();
  });

  it("discards a Scenarios answer that resolves after Reset", async () => {
    const parked = { ...base, status: "awaiting_user", pending: FORM_PENDING, transcript: [T(1, "client→server", "request", { method: "initialize" })] };
    const done = { ...base, status: "done", pending: null, outcome: "stale answer", transcript: parked.transcript };
    mockApi({ runs: [parked, done] });
    render(<App />);
    await ready();
    fireEvent.click(runButton());
    const dialog = await screen.findByRole("dialog", { name: "Client dialog" });
    fireEvent.change(screen.getByLabelText(/Travelers/), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText(/Date/), { target: { value: "2026-12-24" } });
    let release;
    const normal = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init) => {
      const request = normal(url, init);
      if (String(url).includes("/respond")) return new Promise((resolve) => { release = () => request.then(resolve); });
      return request;
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Submit/ }));
    await waitFor(() => expect(release).toBeTypeOf("function"));
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByText(/Reset: your workspace's runs are cleared/)).toBeInTheDocument());
    release();
    await waitFor(() => expect(runButton()).toHaveTextContent("Run"));
    expect(screen.queryByRole("dialog", { name: "Client dialog" })).toBeNull();
    expect(screen.queryByLabelText("Protocol transcript")).toBeNull();
    expect(screen.queryByTestId("outcome")).toBeNull();
  });

  it("does not start a Scenarios run until Reset has settled", async () => {
    const done = { ...base, status: "done", pending: null, outcome: "fresh result", transcript: [T(1, "client→server", "request", { method: "initialize" })] };
    const calls = mockApi({ runs: [done] });
    let release;
    const normal = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init) => String(url).split("?")[0] === "/api/reset"
      ? new Promise((resolve) => { release = () => normal(url, init).then(resolve); })
      : normal(url, init));
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("reset"));
    expect(runButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(runButton());
    expect(calls.filter((c) => c.url === "/api/runs")).toHaveLength(0);
    await act(async () => { release(); });
    await screen.findByTestId("reset-scenarios-status");
    expect(runButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByTestId("outcome")).toHaveTextContent("fresh result"));
    expect(calls.filter((c) => c.url === "/api/runs")).toHaveLength(1);
  });

  it("reconciles a delayed successful header mode reply after Reset without restoring a run", async () => {
    const calls = mockApi();
    const normal = globalThis.fetch.getMockImplementation();
    let release;
    globalThis.fetch.mockImplementation((url, init) => String(url).split("?")[0] === "/api/mode"
      ? new Promise((resolve) => { release = () => normal(url, init).then(resolve); })
      : normal(url, init));
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-real"));
    await waitFor(() => expect(release).toBeTypeOf("function"));
    fireEvent.click(screen.getByTestId("reset"));
    await screen.findByTestId("reset-scenarios-status");
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true"));
    // Reset preserves the server's mode; the successful acknowledged switch must not lie about it.
    expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept");
    expect(calls.filter((c) => c.url === "/api/runs")).toHaveLength(0);
  });

  it("discards a pre-Reset mode's delayed scenario and diagram reload", async () => {
    const calls = mockApi();
    const original = globalThis.fetch.getMockImplementation();
    const normal = async (url, init) => {
      const clean = String(url).split("?")[0];
      if (clean === "/api/scenarios") return { ok: true, status: 200, json: async () => ({ scenarios: [{ id: "stale-real", group: "Form mode", title: "Stale Real choice", blurb: "b", tool: "t", spec: [], expectedFindings: [] }] }) };
      if (clean === "/api/diagram") return { ok: true, status: 200, json: async () => ({ ...DIAGRAM, title: "Stale Real diagram" }) };
      return original(url, init);
    };
    let switching = false;
    let resetDone = false;
    let reloadReached;
    const oldResponses = [];
    const gates = { "/api/scenarios": Promise.withResolvers(), "/api/diagram": Promise.withResolvers() };
    globalThis.fetch.mockImplementation(async (url, init) => {
      const clean = String(url).split("?")[0];
      if (clean === "/api/mode") switching = true;
      if (clean === "/api/reset") resetDone = true;
      const gate = switching && !resetDone ? gates[clean] : null;
      if (!gate) return original(url, init);
      if (clean === "/api/scenarios") reloadReached = true;
      const release = gate.promise.then(() => normal(url, init));
      oldResponses.push(release);
      return release;
    });
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("mode-real"));
    await waitFor(() => expect(reloadReached).toBe(true));
    fireEvent.click(screen.getByTestId("reset"));
    await screen.findByTestId("reset-scenarios-status");
    // A newer user choice owns the generation. Neither old response may undo that choice.
    fireEvent.click(screen.getByTestId("mode-mock"));
    await waitFor(() => expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true"));
    await waitFor(() => expect(screen.getByTestId("node-client")).toBeInTheDocument());
    expect(oldResponses).toHaveLength(2);
    await act(async () => {
      gates["/api/scenarios"].resolve();
      gates["/api/diagram"].resolve();
      await Promise.all(oldResponses);
    });
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Scenario")).toHaveValue("form-accept");
    expect(screen.queryByRole("option", { name: "Stale Real choice" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Stale Real diagram" })).toBeNull();
    expect(screen.queryByText(/could not be reloaded after the mode switch/)).toBeNull();
    expect(calls.filter((c) => c.url === "/api/runs")).toHaveLength(0);
  });

  it("shows the Scenarios Reset failure visibly and replaces it after a successful retry", async () => {
    mockApi();
    const normal = globalThis.fetch.getMockImplementation();
    let fail = true;
    globalThis.fetch.mockImplementation((url, init) => String(url).split("?")[0] === "/api/reset"
      ? fail ? Promise.resolve({ ok: false, status: 503, json: async () => ({ message: "Reset unavailable" }) }) : normal(url, init)
      : normal(url, init));
    render(<App />);
    await ready();
    fireEvent.click(screen.getByTestId("reset"));
    const failure = await screen.findByTestId("reset-scenarios-error");
    expect(failure).toBeVisible();
    expect(failure).toHaveTextContent("Reset failed on the server");
    fail = false;
    fireEvent.click(screen.getByTestId("reset"));
    const success = await screen.findByTestId("reset-scenarios-status");
    expect(success).toHaveTextContent("Reset: your workspace's runs are cleared");
    expect(screen.queryByTestId("reset-scenarios-error")).toBeNull();
  });

  it("the diagram comes from the server's diagram-studio data; with no name the server picks by mode", async () => {
    const calls = mockApi();
    render(<App />);
    await ready();
    await waitFor(() => expect(screen.getByTestId("node-person")).toBeInTheDocument());
    expect(calls.find((c) => c.url.startsWith("/api/diagram")).url).toBe("/api/diagram"); // no name: the workspace's mode picks the actors document
    expect(["person", "client", "server", "browser"].map((id) => screen.getByTestId(`node-${id}`).dataset.color)).toEqual(["dark", "blue", "red", "grey"]);
  });

  it("every API call carries the tab's workspace id", async () => {
    forgetWorkspace();
    const calls = mockApi();
    render(<App />);
    await ready();
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(5));
    const ids = new Set(calls.map((c) => c.headers["x-workspace"]));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(/^w-[0-9a-f]{16}$/);
  });
});

describe("Run buttons keep focus: aria-disabled, not disabled", () => {
  it("Run is aria-disabled while a run is in flight, still focusable, and a second press sends nothing", async () => {
    const done = { ...base, status: "done", pending: null, outcome: "ok", transcript: [T(1, "client→server", "request", { method: "initialize" })] };
    let open; const gate = new Promise((r) => { open = r; });
    const calls = mockApi({ runs: [done], gate });
    render(<App />);
    await ready();
    await waitFor(() => expect(runButton()).not.toHaveAttribute("aria-disabled", "true")); // the scenarios have loaded
    runButton().focus();
    fireEvent.click(runButton());
    await waitFor(() => expect(runButton()).toHaveAttribute("aria-disabled", "true"));
    expect(runButton()).not.toBeDisabled();
    expect(document.activeElement).toBe(runButton());
    fireEvent.click(runButton()); fireEvent.click(runButton());
    expect(calls.filter((c) => c.url === "/api/runs")).toHaveLength(1); // the run is still in flight: the extra presses sent nothing
    open();
    await waitFor(() => expect(runButton()).not.toHaveAttribute("aria-disabled", "true"));
    expect(calls.filter((c) => c.url === "/api/runs")).toHaveLength(1);
  });
  it("Simulate again is aria-disabled until there is a run", async () => {
    mockApi();
    render(<App />);
    await ready();
    expect(screen.getByRole("button", { name: "Simulate again" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Simulate again" })).not.toBeDisabled();
  });
});

describe("Presenter mode", () => {
  const press = (key, init = {}, target = document.body) => fireEvent.keyDown(target, { key, ...init });
  // While the modal is open it owns the keyboard (every key but Escape and Tab is stopped), so presenter keys are tested after "Got it".
  const dismissModal = () => fireEvent.click(screen.getByTestId("mode-modal-ok"));
  it("P toggles it and Esc leaves it; the modal is not part of presenter mode and the Mock | Live toggle stays; the talk track note matches the scenario's group", async () => {
    mockApi();
    render(<App />);
    await ready();
    await waitFor(() => expect(screen.getByText("Form note", { selector: "h3" })).toBeInTheDocument());
    expect(screen.queryByTestId("presenter-say")).not.toBeInTheDocument();
    expect(screen.getByTestId("mode-modal")).toHaveTextContent(MOCK_LINE);
    dismissModal();
    press("p");
    const say = await screen.findByTestId("presenter-say");
    expect(say).toHaveTextContent("Say this about forms."); expect(say).not.toHaveTextContent("broken rules");
    expect(screen.queryByTestId("mode-modal")).toBeNull(); // presenter mode does not bring the dismissed modal back
    expect(screen.getByTestId("mode-mock")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: "bad-idn-http" } });
    expect(screen.getByTestId("presenter-say")).toHaveTextContent("Say this about broken rules.");
    press("Escape");
    expect(screen.queryByTestId("presenter-say")).not.toBeInTheDocument();
    expect(screen.queryByTestId("banner")).toBeNull();
    press("P");
    expect(screen.getByTestId("presenter")).toHaveAttribute("aria-pressed", "true");
    press("Escape");
    expect(screen.getByTestId("presenter")).toHaveAttribute("aria-pressed", "false");
  });
  it("ignores a key with a modifier (Ctrl/Cmd/Alt+P) and a P typed into a field", async () => {
    mockApi();
    render(<App />);
    await ready();
    dismissModal();
    press("p", { ctrlKey: true }); press("p", { metaKey: true }); press("p", { altKey: true });
    expect(screen.getByTestId("presenter")).toHaveAttribute("aria-pressed", "false");
    press("p", {}, screen.getByLabelText("Scenario"));
    expect(screen.getByTestId("presenter")).toHaveAttribute("aria-pressed", "false");
    press("p");
    expect(screen.getByTestId("presenter")).toHaveAttribute("aria-pressed", "true");
  });
});

describe("buildGraph (from the diagram data)", () => {
  const tr = [T(1, "client→server", "request"), T(2, "server→client", "request"), T(3, "person", "ui"), T(4, "client", "browser"), T(5, "browser", "browser"), T(6, "server→client", "error")];
  it("takes its nodes, positions and colours from the data, not from code", () => {
    const g = buildGraph(DIAGRAM, [], 0);
    expect(g.nodes.map((n) => [n.id, n.position.x, n.position.y, n.data.color])).toEqual([["person", 0, 40, "dark"], ["client", 190, 40, "blue"], ["server", 380, 40, "red"], ["browser", 190, 190, "grey"]]);
    // The curve only: the label text rides in the edge's data for the kit's EdgeLabels layer (§8c).
    expect(g.edges.map((e) => [e.id, e.data.text, e.className])).toEqual([["person-client", "choice", "flow-edge flow-edge--idle"], ["client-server", "JSON-RPC", "flow-edge flow-edge--idle"], ["client-browser", "opens URL", "flow-edge flow-edge--idle"], ["browser-server", "server page", "flow-edge flow-edge--idle"]]);
  });
  it("lights only the links a revealed message crossed, and counts them", () => {
    const g = buildGraph(DIAGRAM, tr, 3);
    const e = Object.fromEntries(g.edges.map((x) => [x.id, x.data.text]));
    expect(e).toMatchObject({ "client-server": "2 messages", "person-client": "1 message", "client-browser": "opens URL", "browser-server": "server page" });
  });
  it("marks a link as an error when its last message is an error", () => {
    expect(buildGraph(DIAGRAM, tr, 6).edges.find((x) => x.id === "client-server").className).toBe("flow-edge flow-edge--error");
    expect(buildGraph(DIAGRAM, tr, 2).edges.find((x) => x.id === "client-server").className).toBe("flow-edge flow-edge--seen");
  });
  it("maps every message direction to a link, and ignores server notes", () => {
    expect(["client→server", "server→client", "person", "browser"].map((dir) => linkOf({ dir, kind: "x" }))).toEqual(["client-server", "client-server", "person-client", "browser-server"]);
    expect(linkOf({ dir: "client", kind: "browser" })).toBe("client-browser");
    expect(linkOf({ dir: "server", kind: "note" })).toBeNull();
  });
});
