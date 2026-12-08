import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentRunTab from "../AgentRunTab.jsx";
import { resetServer, respond, startRun } from "../api.js";

vi.mock("../api.js", async (importOriginal) => ({
  ...await importOriginal(),
  getInfo: vi.fn(async () => ({ source: "real", realAvailable: true })),
  startRun: vi.fn(),
  respond: vi.fn(),
  postMode: vi.fn(async () => ({ source: "real", realAvailable: true })),
  resetServer: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../agent-run/useRevealedHops.js", () => ({ default: vi.fn() }));
import useRevealedHops from "../agent-run/useRevealedHops.js";

const wire = (source = "real") => [
  { n: 1, dir: "client→server", kind: "request", method: "tools/call", json: { id: 1, method: "tools/call", params: { access_token: "fake-wire-token" } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
  { n: 2, dir: "server→client", kind: "response", method: null, json: { id: 1, result: { content: [{ type: "text", text: "Recorded answer" }] } }, traceparent: "00-" + "a".repeat(32) + "-b".repeat(16) + "-01" },
];
const finished = ({ source = "real", action = "accept", outcome = "Booked 4 at Harbour Grill." } = {}) => ({
  id: "console-run", scenarioId: "form-accept-real", status: "done", source, pending: null, outcome,
  transcript: [...wire(source), { n: 3, dir: "client→server", kind: "response", method: null, json: { id: 99, result: { action, content: { partySize: 4 } } } }],
});
const liveOf = (hops) => ({
  hops, shown: hops, revealed: hops.length, total: hops.length, playing: false, done: hops.length > 0,
  held: false, last: hops.at(-1) ?? null, toggle: vi.fn(), replay: vi.fn(), skip: vi.fn(),
  stepBack: vi.fn(), stepForward: vi.fn(), speed: 0, setSpeed: vi.fn(),
});

beforeEach(() => {
  cleanup(); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  useRevealedHops.mockImplementation(({ hops }) => liveOf(hops));
  startRun.mockResolvedValue(finished());
});
afterEach(() => { cleanup(); history.replaceState(null, "", "/"); });

async function type(text) {
  const input = screen.getByTestId("composer-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(input.closest("form"));
  await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
}

describe("Agent + Decision Console lab integration", () => {
  it("opens Console without a verdict, request flow or Classic, then remembers explicit Details", async () => {
    sessionStorage.setItem("agentRun.console:mcp-elicitation-lab", JSON.stringify("details"));
    window.history.replaceState(null, "", "/?details=1");
    const { unmount } = render(<AgentRunTab />);
    expect(screen.getByTestId("agent-details")).toBeInTheDocument();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("console-view")).toBeInTheDocument();
    expect(screen.getByText("Every action, explained")).toBeInTheDocument();
    expect(document.querySelector(".console-diagram")).not.toHaveAttribute("open");
    expect(screen.queryByRole("button", { name: "Classic view" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(JSON.parse(sessionStorage.getItem("agentRun.console:mcp-elicitation-lab"))).toBe("details");
    unmount();
    window.history.replaceState(null, "", "/");
    render(<AgentRunTab />);
    expect(screen.getByTestId("agent-details")).toBeInTheDocument();
    expect(startRun).not.toHaveBeenCalled();
  });

  it("keeps the exact agent and draft across views without POST, and supplies one decision to both", async () => {
    render(<AgentRunTab />);
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED"));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("Booked 4 at Harbour Grill.");
    const input = screen.getByTestId("composer-input");
    fireEvent.change(input, { target: { value: "unfinished passenger words" } });
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    const detailsBanner = within(screen.getByTestId("agent-details")).getByTestId("verdict-banner");
    expect(detailsBanner).toHaveTextContent("ALLOWED");
    expect(detailsBanner).toHaveTextContent("Booked 4 at Harbour Grill.");
    expect(screen.getByTestId("composer-input")).toBe(input);
    expect(input).toHaveValue("unfinished passenger words");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("composer-input")).toBe(input);
    expect(input).toHaveValue("unfinished passenger words");
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(respond).not.toHaveBeenCalled();
  });

  it("shows the existing refused decision and keeps evidence collapsed", async () => {
    startRun.mockResolvedValue(finished({ action: "decline", outcome: "No booking made: the person declined." }));
    render(<AgentRunTab />);
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED"));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("No booking made: the person declined.");
    expect(document.querySelector(".console-trace")).not.toHaveAttribute("open");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("No booking made: the person declined.");
  });

  it("passes the lab reveal controller to Step and sends no request", () => {
    const live = { ...liveOf([]), shown: [wire()[0]], revealed: 1, total: 2, done: false, stepForward: vi.fn() };
    useRevealedHops.mockReturnValue(live);
    render(<AgentRunTab />);
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(live.stepForward).toHaveBeenCalledTimes(1);
    expect(startRun).not.toHaveBeenCalled();
    expect(respond).not.toHaveBeenCalled();
  });

  it("starts over with the kit's shared control after a completed decision", async () => {
    render(<AgentRunTab />);
    await type("Show my trip");
    fireEvent.click(await screen.findByTestId("start-over"));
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
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Booked 4 at Harbour Grill.");
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    completeReveal = true;
    rerender(<AgentRunTab />);
    expect(within(screen.getByTestId("agent-details")).getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  it("does not resurrect a late answer after kit Start over", async () => {
    startRun.mockResolvedValue({ ...finished(), status: "awaiting_user", pending: { kind: "form", mode: "form", server: { name: "Local SDK", version: "1" }, fields: [], compliance: [], errors: null, requestedSchema: { type: "object", properties: {} } } });
    let finish;
    respond.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const runActive = vi.fn();
    render(<AgentRunTab runActive={runActive} />);
    await type("Show my trip");
    fireEvent.click(await screen.findByRole("button", { name: "Submit (accept)", exact: true }));
    await waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("start-over"));
    await act(async () => { finish(finished()); await respond.mock.results[0].value; });
    expect(resetServer).toHaveBeenCalledTimes(1);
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
    // App's header Reset advances resetKey after its server reset completes.
    rerender(<AgentRunTab resetKey={1} />);
    expect(screen.queryByTestId("turn")).toBeNull();
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED"));
    await act(async () => { fail(new Error("late old answer failed")); await respond.mock.results[0].value.catch(() => {}); });
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4 at Harbour Grill.");
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    expect(startRun).toHaveBeenCalledTimes(2);
  });

  it("uses redacted Real evidence in Console and Details, never the raw fixture token", async () => {
    startRun.mockResolvedValue(finished({ outcome: "Rejected access_token=fake-wire-token. Nothing was sent." }));
    render(<AgentRunTab />);
    await type("Show my trip");
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("[redacted]"));
    expect(document.body).not.toHaveTextContent("fake-wire-token");
    fireEvent.click(document.querySelector(".console-trace > summary"));
    await waitFor(() => expect(screen.getByTestId("console-trace-1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Expand step 1", exact: true }));
    expect(document.body).not.toHaveTextContent("fake-wire-token");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(document.body).not.toHaveTextContent("fake-wire-token");
  });
});
