import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentRunTab from "../AgentRunTab.jsx";
import { getRun, listRuns, resetServer, respond, startRun } from "../api.js";
import { CONSOLE_PROMPT_GROUPS } from "../consoleData.js";

vi.mock("../api.js", async (importOriginal) => ({
  ...await importOriginal(),
  getInfo: vi.fn(async () => ({ source: "real", realAvailable: true })),
  startRun: vi.fn(),
  respond: vi.fn(),
  postMode: vi.fn(async () => ({ source: "real", realAvailable: true })),
  resetServer: vi.fn(async () => ({ ok: true })),
  getRun: vi.fn(),
  listRuns: vi.fn(),
}));
vi.mock("../agent-run/useRevealedHops.js", () => ({ default: vi.fn() }));
vi.mock("../diagram-kit/DiagramKit.jsx", async (importOriginal) => ({
  ...await importOriginal(),
  EdgeLabels: ({ items, onSelect }) => items.map((item) => <button type="button" key={item.id} data-testid={`dk-label-${item.id}`} className={item.active ? "dk-label--on" : ""} onClick={() => onSelect?.(item)}>{item.text}</button>),
}));
import useRevealedHops from "../agent-run/useRevealedHops.js";
// Production-motion adapter cases use the real clock and real reveal effect; only test doubles
// for network I/O and React Flow painting stay in place.
const actualUseRevealedHops = (await vi.importActual("../agent-run/useRevealedHops.js")).default;

const wire = () => [
  { n: 1, dir: "client→server", kind: "request", method: "tools/call", json: { id: 1, method: "tools/call", params: { access_token: "fake-wire-token" } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
  { n: 2, dir: "server→client", kind: "response", method: null, json: { id: 1, result: { content: [{ type: "text", text: "Recorded answer" }] } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
];
const finished = ({ source = "real", action = "accept", outcome = "Booked 4 traveler(s) on PGA101." } = {}) => ({
  id: "console-run", scenarioId: "form-accept-real", status: "done", source, pending: null, outcome,
  transcript: [...wire(), { n: 3, dir: "client→server", kind: "response", method: null, json: { id: 99, result: { action, content: { travelers: 4 } } } }],
});
const liveOf = (hops) => ({
  hops, shown: hops, revealed: hops.length, total: hops.length, playing: false, done: hops.length > 0,
  held: false, last: hops.at(-1) ?? null, toggle: vi.fn(), replay: vi.fn(), skip: vi.fn(),
  stepBack: vi.fn(), stepForward: vi.fn(), speed: 0, setSpeed: vi.fn(),
});
function mount(extra = {}) {
  // The real ShellBar dispatches the reset event; App's resetKey and duplicate-call guard are covered by App tests.
  return render(<AgentRunTab shellBar={{ brand: { mark: "EL", name: "MCP Elicitation LAB", logo: { src: "./branding/ping-identity.svg", alt: "Ping Identity" } }, onReset: vi.fn() }} {...extra} />);
}
const reset = () => fireEvent.click(screen.getByTestId("reset"));
const productionMotion = () => {
  vi.stubEnv("MODE", "production");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const revealed = vi.fn();
  useRevealedHops.mockImplementation((props) => {
    const actual = actualUseRevealedHops(props);
    revealed(actual.shown.map((hop) => hop.n));
    return actual;
  });
  return revealed;
};

beforeEach(() => {
  cleanup(); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  listRuns.mockResolvedValue({ runs: [] });
  getRun.mockResolvedValue(finished());
  useRevealedHops.mockImplementation(({ hops, ...options }) => {
    expect(options).toMatchObject({ intervalMs: 900, animate: expect.any(Boolean) });
    return liveOf(hops);
  });
  startRun.mockResolvedValue(finished());
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); cleanup(); document.querySelectorAll("base").forEach((base) => base.remove()); history.replaceState(null, "", "/"); });

async function type(text) {
  const input = screen.getByTestId("composer-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(input.closest("form"));
  await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
}

describe("published Console and unchanged Details lab integration", () => {
  it("opens Console without a verdict in either view, keeps its teaching and request flow, and remembers Details", () => {
    sessionStorage.setItem("agentRun.console:mcp-elicitation-lab", JSON.stringify("details"));
    window.history.replaceState(null, "", "/?details=1");
    const { unmount } = render(<AgentRunTab />);
    expect(screen.getByTestId("agent-details")).toBeInTheDocument();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("console-view")).toBeInTheDocument();
    expect(screen.getByText("MCP elicitation, from request to answer")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Request flow" })).toBeInTheDocument();
    expect(screen.getByTestId("console-empty-run")).toHaveTextContent("Only the steps the run actually reports");
    expect(screen.queryByRole("button", { name: "Classic view" })).toBeNull();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(JSON.parse(sessionStorage.getItem("agentRun.console:mcp-elicitation-lab"))).toBe("details");
    unmount();
    window.history.replaceState(null, "", "/");
    render(<AgentRunTab />);
    expect(screen.getByTestId("agent-details")).toBeInTheDocument();
    expect(startRun).not.toHaveBeenCalled();
  });

  it("restores the newest recorded run and its one conversation without replaying it after refresh", async () => {
    const recorded = { ...finished(), id: "newest-recorded-run" };
    listRuns.mockResolvedValue({ runs: [recorded, { ...finished(), id: "older-run", outcome: "An older answer must not return." }] });
    const { unmount } = mount();
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(screen.getAllByRole("listitem").filter((item) => item.classList.contains("turn"))).toHaveLength(1);
    expect(screen.getByText("Show my trip", { selector: ".turn__said" })).toBeInTheDocument();
    expect(screen.queryByTestId("console-empty-run")).toBeNull();
    expect(document.querySelector('.react-flow__node[data-id="agent"]')).toBeInTheDocument();
    expect(document.querySelector('.react-flow__node[data-id="mcp"]')).toBeInTheDocument();
    expect(Number(screen.getByRole("separator", { name: "Diagram height" }).getAttribute("aria-valuenow"))).toBeGreaterThan(120);
    for (const name of ["Agent activity", "Active Tokens"]) {
      expect(screen.getByRole("region", { name })).toHaveTextContent("No content");
      expect(screen.getByRole("region", { name }).style.getPropertyValue("--console-panel-height")).toBe("96px");
      expect(screen.getByRole("region", { name }).querySelector("ol")).toBeNull();
    }
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "newest-recorded-run:restored" }));
    expect(startRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    for (const view of ["Sequence", "Movie reel", "Topology", "Tokens", "Flow"]) expect(screen.getByRole("button", { name: view, exact: true })).toBeInTheDocument();
    unmount();
    mount();
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(listRuns).toHaveBeenCalledTimes(2);
    expect(startRun).not.toHaveBeenCalled();
    reset();
    await waitFor(() => expect(resetServer).toHaveBeenCalledOnce());
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
  });


  it("does not apply an earlier Reset again when a later run restores after remounting", async () => {
    const recorded = { ...finished(), id: "new-run-after-earlier-reset" };
    listRuns.mockResolvedValue({ runs: [recorded] });
    const { rerender, unmount } = mount({ resetKey: 0 });
    rerender(<AgentRunTab resetKey={1} />);
    expect(screen.queryByTestId("turn")).toBeNull();
    unmount();
    mount({ resetKey: 1 });
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "new-run-after-earlier-reset:restored" }));
    expect(startRun).not.toHaveBeenCalled();
  });


  it.each([
    { outcome: "success", reject: false },
    { outcome: "failure", reject: true },
  ])("an inherited in-flight Reset blocks stale restoration and prompts until its $outcome", async ({ reject }) => {
    let settleHistory;
    let settleReset;
    listRuns.mockReturnValue(new Promise((resolve) => { settleHistory = () => resolve({ runs: [{ ...finished(), id: "cleared-history" }] }); }));
    const request = new Promise((resolve, fail) => { settleReset = () => (reject ? fail : resolve)(reject ? new Error("HTTP 503") : { reset: true }); });
    mount({ resetKey: 1, resetRequestRef: { current: request } });
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByTestId("console-prompt-form-accept-real"));
    expect(startRun).not.toHaveBeenCalled();
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    await act(async () => { settleHistory(); });
    expect(screen.queryByTestId("turn")).toBeNull();
    await act(async () => { settleReset(); await request.catch(() => {}); });
    await waitFor(() => expect(screen.getByTestId("console-prompt-form-accept-real")).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Book a flight" } });
    expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(startRun).not.toHaveBeenCalled();
    expect(listRuns).toHaveBeenCalledTimes(1);
    if (reject) expect(screen.getByTestId("reset-error")).toHaveTextContent("Local clear only. Reset failed: HTTP 503");
    else expect(screen.queryByTestId("reset-error")).toBeNull();
  });


  it("restores a parked elicitation and answers that same run", async () => {
    const parked = { ...finished(), id: "restored-parked", status: "awaiting_user", outcome: null, pending: { kind: "form", mode: "form", server: { name: "Example MCP", version: "1" }, message: "Trip details", buttons: ["accept", "decline", "cancel"], fields: [{ kind: "number", name: "travelers", label: "Travelers", required: true, default: 2, min: 1, max: 12 }], compliance: [] }, transcript: wire().slice(0, 1) };
    listRuns.mockResolvedValue({ runs: [parked] });
    respond.mockResolvedValue({ ...parked, status: "done", pending: null, outcome: "Booked 2 traveler(s) on PGA101.", transcript: wire() });
    mount();
    expect(await screen.findByTestId("chat-elicit")).toBeInTheDocument();
    expect(screen.getByText("Waiting for your answer")).toBeInTheDocument();
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "restored-parked:restored" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit (accept)" }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith("restored-parked", "accept", { travelers: 2 }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 2 traveler(s) on PGA101.");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "restored-parked:restored" }));
    expect(startRun).not.toHaveBeenCalled();
  });


  it("follows a restored running record to its parked form without creating a run", async () => {
    const running = { ...finished(), id: "restoring-running", status: "running", outcome: null, transcript: wire().slice(0, 1) };
    const parked = { ...running, status: "awaiting_user", pending: { kind: "form", mode: "form", server: { name: "Example MCP", version: "1" }, message: "Trip details", buttons: ["accept", "decline", "cancel"], fields: [{ kind: "number", name: "travelers", label: "Travelers", required: true, default: 2, min: 1, max: 12 }], compliance: [] } };
    listRuns.mockResolvedValueOnce({ runs: [running] });
    getRun.mockResolvedValue(parked);
    respond.mockResolvedValue({ ...finished(), id: running.id });
    mount();
    expect(await screen.findByRole("status", { name: "Working on it…" })).toBeInTheDocument();
    expect(screen.queryByText(/^Done \d+ steps ran$/)).toBeNull();
    expect(screen.getByRole("button", { name: "Show my trip (used)" })).toHaveAttribute("aria-disabled", "true");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "restoring-running:restored" }));
    expect(screen.queryByTestId("turn-answer-text")).toBeNull();
    expect(await screen.findByTestId("chat-elicit")).toBeInTheDocument();
    await waitFor(() => expect(getRun).toHaveBeenCalledWith(running.id));
    expect(getRun).toHaveBeenCalledTimes(1);
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "restoring-running:restored" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(getRun).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Submit (accept)" }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith(running.id, "accept", { travelers: 2 }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "restoring-running:restored" }));
    expect(screen.getByRole("button", { name: "Show my trip (used)" })).not.toHaveAttribute("aria-disabled", "true");
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(listRuns).toHaveBeenCalledTimes(1);
    expect(getRun).toHaveBeenCalledTimes(1);
    expect(startRun).not.toHaveBeenCalled();
  });


  it("reveals a directly started and answered ordinary hold from the next hop with production motion", async () => {
    const revealed = productionMotion();
    const pending = { kind: "form", mode: "form", server: { name: "Example MCP", version: "1" }, message: "Trip details", buttons: ["accept", "decline", "cancel"], fields: [{ kind: "number", name: "travelers", label: "Travelers", required: true, default: 2, min: 1, max: 12 }], compliance: [] };
    startRun.mockResolvedValue({ ...finished(), id: "direct-hold", status: "awaiting_user", outcome: null, pending, transcript: [wire()[0], { n: 2, method: "elicitation/create", dir: "server→client", kind: "request", json: {} }] });
    respond.mockResolvedValue({ ...finished(), id: "direct-hold" });
    mount();
    await type("Show my trip");
    await waitFor(() => expect(revealed).toHaveBeenLastCalledWith([1, 2]), { timeout: 3000 });
    revealed.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Submit (accept)" }));
    await waitFor(() => expect(revealed).toHaveBeenLastCalledWith([1, 2, 3, 4]), { timeout: 2500 });
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: true, runKey: "direct-hold:active" }));
    expect(revealed).not.toHaveBeenCalledWith([]);
    expect(revealed).not.toHaveBeenCalledWith([1]);
  }, 7000);


  it.each(["direct", "parked"])("reveals every appended hop of a restored $1 completion with production motion", async (path) => {
    const revealed = productionMotion();
    const running = { ...finished(), id: `restored-${path}`, status: "running", outcome: null, transcript: wire() };
    const parked = { ...running, status: "awaiting_user", pending: { kind: "form", mode: "form", server: { name: "Example MCP", version: "1" }, message: "Trip details", buttons: ["accept", "decline", "cancel"], fields: [{ kind: "number", name: "travelers", label: "Travelers", required: true, default: 2, min: 1, max: 12 }], compliance: [] }, transcript: [...wire(), { n: 3, method: "elicitation/create", dir: "server→client", kind: "request", json: {} }] };
    const done = { ...finished(), id: running.id, transcript: [...parked.transcript, { n: 4, dir: "client→server", kind: "response", method: null, json: { id: 99, result: { action: "accept", content: { travelers: 2 } } } }] };
    listRuns.mockResolvedValue({ runs: [running] });
    getRun.mockResolvedValue(path === "direct" ? done : parked);
    if (path === "parked") respond.mockResolvedValue(done);
    mount();
    await waitFor(() => expect(revealed).toHaveBeenLastCalledWith([1, 2]));
    await waitFor(() => expect(getRun).toHaveBeenCalledWith(running.id));
    if (path === "parked") {
      await waitFor(() => expect(revealed).toHaveBeenLastCalledWith([1, 2, 3]));
      fireEvent.click(await screen.findByRole("button", { name: "Submit (accept)" }));
    }
    await waitFor(() => expect(revealed).toHaveBeenLastCalledWith([1, 2, 3, 4, 5]), { timeout: 2500 });
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "complete"));
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: `restored-${path}:restored` }));
    expect(revealed).not.toHaveBeenCalledWith([1]);
    expect(startRun).not.toHaveBeenCalled();
  }, 7000);


  it("keeps a Console topology selection through later same-run reveal updates", async () => {
    const revealed = productionMotion();
    startRun.mockResolvedValue({ ...finished(), id: "manual-console-selection", transcript: [...wire(), { n: 3, dir: "client→server", kind: "response", method: null, json: { id: 99, result: { action: "accept", content: { travelers: 4 } } } }, { n: 4, dir: "server→client", kind: "request", method: "tools/list", json: { id: 7 } }] });
    mount();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("dk-label-h1")).toBeVisible());
    expect(screen.queryByTestId("console-trace-1")).toBeNull();
    fireEvent.click(screen.getByTestId("dk-label-h1"));
    await waitFor(() => expect(revealed).toHaveBeenLastCalledWith([1, 2, 3, 4]), { timeout: 3000 });
    expect(screen.getByTestId("dk-label-h1")).toHaveClass("dk-label--on");
    expect(screen.getByTestId("dk-label-h4")).not.toHaveClass("dk-label--on");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("step-detail")).toHaveTextContent("The MCP client sends the MCP server an MCP message");
  }, 7000);


  it("keeps the restored prefix on one shared reveal generation through parking and its answer with normal motion", async () => {
    vi.stubEnv("MODE", "production");
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const generations = [];
    useRevealedHops.mockImplementation((props) => {
      const actual = actualUseRevealedHops(props);
      if (!generations.some((generation) => generation.runKey === props.runKey)) generations.push({ runKey: props.runKey, displayed: props.hops.slice(0, actual.revealed).map((hop) => hop.n) });
      return actual;
    });
    const running = { ...finished(), id: "actual-restored-reveal", status: "running", outcome: null, transcript: wire().slice(0, 1) };
    const pending = { kind: "form", mode: "form", server: { name: "Example MCP", version: "1" }, message: "Trip details", buttons: ["accept", "decline", "cancel"], fields: [{ kind: "number", name: "travelers", label: "Travelers", required: true, default: 2, min: 1, max: 12 }], compliance: [] };
    listRuns.mockResolvedValueOnce({ runs: [running] });
    getRun.mockResolvedValue({ ...running, status: "awaiting_user", pending });
    respond.mockResolvedValue({ ...finished(), id: running.id });
    mount();
    await waitFor(() => expect(getRun).toHaveBeenCalledWith(running.id));
    expect(await screen.findByTestId("chat-elicit")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Submit (accept)" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "actual-restored-reveal:restored" }));
    expect(generations.map((generation) => generation.runKey)).toEqual(["", "actual-restored-reveal:restored"]);
    expect(generations.at(-1).displayed).not.toEqual([1]);
    expect(startRun).not.toHaveBeenCalled();
  });


  it("follows a restored continuation to its terminal answer without replaying the run", async () => {
    const running = { ...finished(), id: "restoring-continuation", status: "running", outcome: null, transcript: wire().slice(0, 1) };
    listRuns.mockResolvedValueOnce({ runs: [running] });
    getRun.mockResolvedValue({ ...finished(), id: running.id });
    mount();
    expect(await screen.findByRole("status", { name: "Working on it…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show my trip (used)" })).toHaveAttribute("aria-disabled", "true");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "restoring-continuation:restored" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ animate: false, runKey: "restoring-continuation:restored" }));
    await waitFor(() => expect(getRun).toHaveBeenCalledWith(running.id));
    expect(screen.getByRole("button", { name: "Show my trip (used)" })).not.toHaveAttribute("aria-disabled", "true");
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(listRuns).toHaveBeenCalledTimes(1);
    expect(getRun).toHaveBeenCalledTimes(1);
    expect(startRun).not.toHaveBeenCalled();
    expect(respond).not.toHaveBeenCalled();
  });


  it("keeps working and retries after a transient restored-run read failure", async () => {
    vi.useFakeTimers();
    try {
      const running = { ...finished(), id: "transiently-unavailable", status: "running", outcome: null, transcript: wire().slice(0, 1) };
      listRuns.mockResolvedValue({ runs: [running] });
      getRun.mockRejectedValueOnce(Object.assign(new Error("temporarily unavailable"), { status: 503 }))
        .mockResolvedValueOnce({ ...finished(), id: running.id });
      mount();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByRole("status", { name: "Working on it…" })).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(getRun).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status", { name: "Working on it…" })).toBeInTheDocument();
      expect(screen.queryByTestId("turn-answer-text")).toBeNull();
      expect(screen.getByRole("button", { name: "Show my trip (used)" })).toHaveAttribute("aria-disabled", "true");
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(getRun).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
      expect(screen.getByRole("button", { name: "Show my trip (used)" })).not.toHaveAttribute("aria-disabled", "true");
      await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
      expect(getRun).toHaveBeenCalledTimes(2);
      expect(listRuns).toHaveBeenCalledTimes(1);
      expect(startRun).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });


  it("keeps a genuinely empty or unreadable workspace empty instead of inventing evidence", async () => {
    const { unmount } = mount();
    await waitFor(() => expect(listRuns).toHaveBeenCalledOnce());
    expect(screen.getAllByTestId("console-empty-run")).not.toHaveLength(0);
    unmount();
    listRuns.mockRejectedValueOnce(new Error("Recorded runs are unavailable"));
    mount();
    await waitFor(() => expect(listRuns).toHaveBeenCalledTimes(2));
    expect(screen.getAllByTestId("console-empty-run")).not.toHaveLength(0);
    expect(screen.queryByTestId("turn-answer-text")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(startRun).not.toHaveBeenCalled();
  });


  it.each(["reset", "prompt"])("discards late restoration after a newer %s", async (newer) => {
    let release;
    listRuns.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    if (newer === "prompt") startRun.mockReturnValueOnce(new Promise(() => {}));
    mount();
    if (newer === "reset") reset();
    else {
      fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Show my trip" } });
      fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
      await waitFor(() => expect(startRun).toHaveBeenCalledOnce());
    }
    await act(async () => release({ runs: [finished()] }));
    if (newer === "reset") expect(screen.queryByTestId("turn")).toBeNull();
    else {
      expect(screen.queryByTestId("turn-answer-text")).toBeNull();
      expect(screen.queryByText("An older answer must not return.")).toBeNull();
      expect(screen.getAllByTestId("turn")).toHaveLength(1);
      expect(screen.getByRole("status", { name: "Working on it…" })).toBeInTheDocument();
      expect(screen.getByTestId("composer-input")).toHaveValue("Show my trip");
    }
    expect(screen.getAllByTestId("console-empty-run")).not.toHaveLength(0);
  });


  it("discards an in-flight running refresh after Reset", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      let finish;
      listRuns.mockResolvedValue({ runs: [{ ...finished(), id: "poll-cancelled", status: "running", outcome: null }] });
      getRun.mockImplementation(async () => {
        calls += 1;
        return new Promise((resolve) => { finish = resolve; });
      });
      mount();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText("Show my trip", { selector: ".turn__said" })).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(calls).toBe(1);
      reset();
      await act(async () => { finish({ ...finished(), id: "poll-cancelled" }); });
      expect(screen.queryByTestId("turn")).toBeNull();
      expect(startRun).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(calls).toBe(1);
    } finally { vi.useRealTimers(); }
  });


  it("stops polling and unlocks when a restored active run has been evicted", async () => {
    listRuns.mockResolvedValue({ runs: [{ ...finished(), id: "evicted-running", status: "running", outcome: null }] });
    getRun.mockRejectedValue(Object.assign(new Error("not found"), { code: "not_found", status: 404 }));
    mount();
    expect(await screen.findByRole("status", { name: "Working on it…" })).toBeInTheDocument();
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("This recorded run is no longer available. Start another prompt to run again.");
    expect(getRun).toHaveBeenCalledWith("evicted-running");
    expect(screen.getByRole("button", { name: "Show my trip (used)" })).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("console-empty-run")).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(getRun).toHaveBeenCalledTimes(1);
    expect(startRun).not.toHaveBeenCalled();
  });


  it("keeps the exact agent and draft across views without POST, and supplies one decision to Details", async () => {
    mount();
    await type("Show my trip");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(screen.getByRole("button", { name: "Show my trip (used)" })).toHaveAttribute("aria-pressed", "true");
    const input = screen.getByTestId("composer-input");
    fireEvent.change(input, { target: { value: "unfinished passenger words" } });
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    const detailsBanner = within(screen.getByTestId("agent-details")).getByTestId("verdict-banner");
    expect(detailsBanner).toHaveTextContent("ALLOWED");
    expect(detailsBanner).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(screen.getByTestId("composer-input")).toBe(input);
    expect(input).toHaveValue("unfinished passenger words");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("composer-input")).toBe(input);
    expect(input).toHaveValue("unfinished passenger words");
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(respond).not.toHaveBeenCalled();
  });

  it("shows the run-derived refusal on the request flow, full explanation in Chat, and decision in Details", async () => {
    startRun.mockResolvedValue(finished({ action: "decline", outcome: "No booking made: the person declined." }));
    mount();
    await type("Show my trip");
    expect(await screen.findByTestId("console-refusal")).toHaveTextContent("Refused at agent: Response");
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("No booking made: the person declined.");
    expect(screen.getByRole("button", { name: "Collapse Agent activity" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("No booking made: the person declined.");
  });

  it("exposes All prompts on the landing Console, with a root base for the kit logo", () => {
    mount();
    expect(screen.getByTestId("prompt-suggestions")).toBeVisible();
    expect(screen.getAllByRole("combobox", { name: "All prompts" })).toHaveLength(1);
  });

  it("uses the kit's light branded shell on Console and the lab brand on Details", () => {
    mount({ shellBar: { brand: { mark: "EL", name: "MCP Elicitation LAB" }, onReset: vi.fn() } });
    expect(screen.getByTestId("shell-bar")).toHaveClass("shell-bar--console");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByRole("img", { name: "Ping Identity" })).not.toBeInTheDocument();
    expect(screen.getByTestId("shell-brand")).toHaveTextContent("MCP Elicitation LAB");
  });

  it("keeps the light Ping Identity branding when the lab supplies navigation", () => {
    mount({ shellBar: { brand: { mark: "EL", name: "MCP Elicitation LAB" }, nav: { items: [{ id: "agent", label: "Agent run" }], current: "agent", onSelect: vi.fn() }, onReset: vi.fn() } });
    expect(screen.getByTestId("shell-bar")).toHaveClass("shell-bar--console");
    expect(screen.getByRole("img", { name: "Ping Identity" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Agent run" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByRole("img", { name: "Ping Identity" })).not.toBeInTheDocument();
  });

  it("resolves the kit logo to the root SVG at a trailing-slash proxy URL", () => {
    const base = document.createElement("base");
    base.href = "/";
    document.head.append(base);
    window.history.replaceState(null, "", "/mcp-elicitation-LAB/");
    mount();
    const logo = screen.getByRole("img", { name: "Ping Identity" });
    expect(logo).toHaveAttribute("src", "./branding/ping-identity.svg");
    expect(logo.src).toBe(`${window.location.origin}/branding/ping-identity.svg`);
    base.remove();
  });

  it("auto-sends Console presets and independently fills an editable draft from All prompts", async () => {
    mount();
    fireEvent.click(screen.getByTestId("console-prompt-form-accept-real"));
    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(startRun).toHaveBeenCalledWith({ scenarioId: "form-accept-real" });
    expect(await screen.findByTestId("composer-input")).toHaveValue("Show my trip");
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    fireEvent.change(screen.getByRole("combobox", { name: "All prompts" }), { target: { value: "url-create-real" } });
    expect(screen.getByTestId("composer-input")).toHaveValue("Store my API key");
    expect(startRun).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Store my API key" } });
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(2));
    expect(startRun).toHaveBeenLastCalledWith({ scenarioId: "url-create-real" });
  });

  it.each(CONSOLE_PROMPT_GROUPS.flatMap((group) => group.items))("picker route $id sends only its declared scenario", async ({ id, text }) => {
    mount();
    fireEvent.change(screen.getByRole("combobox", { name: "All prompts" }), { target: { value: id } });
    expect(screen.getByTestId("composer-input")).toHaveValue(text);
    expect(startRun).not.toHaveBeenCalled();
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(startRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(startRun).toHaveBeenCalledWith({ scenarioId: id });
  });

  it("offers Show all steps during the Details reveal without replacing its hold boundary", async () => {
    const skip = vi.fn();
    let revealing = false;
    useRevealedHops.mockImplementation(({ hops, ...options }) => {
      expect(options.intervalMs).toBe(900);
      return { ...liveOf(hops), revealed: revealing ? 1 : hops.length, shown: revealing ? hops.slice(0, 1) : hops, done: !revealing, playing: revealing, skip };
    });
    const { rerender } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    await type("Show my trip");
    revealing = true;
    rerender(<AgentRunTab shellBar={{ brand: { mark: "EL", name: "MCP Elicitation LAB" }, onReset: vi.fn() }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show all steps" }));
    expect(skip).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  it("passes the lab reveal controller to Step for an actual partial run and sends no request", async () => {
    let live;
    useRevealedHops.mockImplementation(({ hops }) => {
      const shown = hops.slice(0, -1);
      live = { ...liveOf(hops), shown, revealed: shown.length, done: false, last: shown.at(-1) ?? null, stepForward: vi.fn() };
      return live;
    });
    mount();
    await type("Show my trip");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(live.hops.length).toBeGreaterThan(1); // the partial view comes from the run-derived hops, not an empty fixture
    expect(screen.getByRole("button", { name: "Step" })).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(live.stepForward).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(respond).not.toHaveBeenCalled();
  });

  it("greets on an empty Console, replaces it with a genuine result and returns it after Reset", async () => {
    const greeting = "Welcome to Ping Air Agent, how can I help?";
    mount();
    expect(screen.getByRole("heading", { name: greeting, exact: true })).toBeInTheDocument();
    expect(screen.queryByTestId("turn")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("starters")).toHaveTextContent("Each prompt runs the lab's real SDK wire");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    await type("Show my trip");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(screen.queryByText(greeting)).toBeNull();
    expect(Number(screen.getByRole("separator", { name: "Diagram height" }).getAttribute("aria-valuenow"))).toBeGreaterThan(120);
    reset();
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("heading", { name: greeting, exact: true })).toBeInTheDocument();
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(screen.getByTestId("console-diagram-canvas")).toHaveStyle({ height: "120px" });
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  it("clears a controlled draft from an empty conversation through the shared Top Menu Reset bridge", async () => {
    mount();
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "An unfinished draft" } });
    reset();
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("composer-input")).toHaveValue("");
    expect(startRun).not.toHaveBeenCalled();
  });

  it("Resets a genuinely parked form without fabricating a decline or clearing the server twice", async () => {
    startRun.mockResolvedValueOnce({ ...finished(), status: "awaiting_user", pending: { kind: "form", mode: "form", server: { name: "Example MCP", version: "1" }, message: "Trip details", buttons: ["accept", "decline", "cancel"], fields: [{ kind: "number", name: "travelers", label: "Travelers", required: true, default: 2, min: 1, max: 12 }], compliance: [] }, transcript: wire() });
    respond.mockResolvedValueOnce({ ...finished(), status: "done" });
    mount();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    reset();
    await waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(respond).toHaveBeenCalledWith("console-run", "cancel");
    // Reset clears the run only after denying it; the normal animated identity contains no restored phase.
    expect(useRevealedHops.mock.calls.some(([options]) => options.runKey === "console-run:active")).toBe(true);
    expect(useRevealedHops.mock.calls.map(([options]) => options.runKey)).not.toContain("console-run:restored");
    expect(useRevealedHops).toHaveBeenLastCalledWith(expect.objectContaining({ runKey: "" }));
    expect(screen.queryByTestId("chat-elicit")).toBeNull();
    expect(screen.queryByTestId("turn")).toBeNull();
  });

  it("starts over through the shared Top Menu Reset bridge", async () => {
    mount();
    await type("Show my trip");
    reset();
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  it("withholds the decision until the recorded answer hop is revealed", async () => {
    let completeReveal = false;
    useRevealedHops.mockImplementation(({ hops }) => {
      const live = liveOf(hops);
      if (hops.length && !completeReveal) Object.assign(live, { shown: hops.filter((hop) => hop.kind !== "agent-reply"), revealed: hops.length - 1, done: false, playing: false, last: hops.find((hop) => hop.kind !== "agent-reply") });
      return live;
    });
    const { rerender } = render(<AgentRunTab />);
    await type("Show my trip");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    completeReveal = true;
    rerender(<AgentRunTab />);
    expect(within(screen.getByTestId("agent-details")).getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.queryByTestId("console-refusal")).toBeNull();
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  it("blocks shared Reset during a busy answer, then clears the completed run once", async () => {
    startRun.mockResolvedValue({ ...finished(), status: "awaiting_user", pending: { kind: "form", mode: "form", server: { name: "Local SDK", version: "1" }, fields: [], compliance: [], errors: null, requestedSchema: { type: "object", properties: {} } } });
    let finish;
    respond.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const runActive = vi.fn();
    mount({ runActive });
    await type("Show my trip");
    fireEvent.click(await screen.findByRole("button", { name: "Submit (accept)", exact: true }));
    await waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
    reset();
    await waitFor(() => expect(screen.getByTestId("start-over-note")).toHaveTextContent("An answer to the approval is still on its way"));
    expect(resetServer).not.toHaveBeenCalled();
    expect(screen.getByTestId("chat-elicit")).toBeInTheDocument();
    await act(async () => { finish(finished()); await respond.mock.results[0].value; });
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101."));
    reset();
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(respond).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    expect(runActive).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByTestId("turn")).toBeNull();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
  });

  it("does not let a late rejection from the pre-Reset answer clear a newer run", async () => {
    startRun.mockResolvedValueOnce({ ...finished(), status: "awaiting_user", pending: { kind: "form", mode: "form", server: { name: "Local SDK", version: "1" }, fields: [], compliance: [], errors: null, requestedSchema: { type: "object", properties: {} } } });
    let fail;
    respond.mockReturnValue(new Promise((resolve, reject) => { fail = reject; }));
    const { rerender } = render(<AgentRunTab resetKey={0} />);
    await type("Show my trip");
    fireEvent.click(await screen.findByRole("button", { name: "Submit (accept)", exact: true }));
    await waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
    rerender(<AgentRunTab resetKey={1} />); // App advances resetKey after reset
    expect(screen.queryByTestId("turn")).toBeNull();
    await type("Show my trip");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED"));
    await act(async () => { fail(new Error("late old answer failed")); await respond.mock.results[0].value.catch(() => {}); });
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 traveler(s) on PGA101.");
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    expect(startRun).toHaveBeenCalledTimes(2);
  });

  it("uses redacted Real evidence in Console and Details, never the raw fixture token", async () => {
    startRun.mockResolvedValue(finished({ outcome: "Rejected access_token=fake-wire-token. Nothing was sent." }));
    mount();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("[redacted]"));
    expect(document.body).not.toHaveTextContent("fake-wire-token");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    fireEvent.click(screen.getByTestId("row-1"));
    expect(screen.getByTestId("step-detail")).toHaveTextContent("The MCP client sends the MCP server an MCP message");
    expect(document.body).not.toHaveTextContent("fake-wire-token");
  });
});
