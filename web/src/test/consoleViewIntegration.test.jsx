import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentRunTab from "../AgentRunTab.jsx";
import { resetServer, respond, startRun } from "../api.js";
import { CONSOLE_PROMPT_GROUPS } from "../consoleData.js";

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

beforeEach(() => {
  cleanup(); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  useRevealedHops.mockImplementation(({ hops, ...options }) => {
    expect(options).toMatchObject({ intervalMs: 900, animate: expect.any(Boolean) });
    return liveOf(hops);
  });
  startRun.mockResolvedValue(finished());
});
afterEach(() => { cleanup(); document.querySelectorAll("base").forEach((base) => base.remove()); history.replaceState(null, "", "/"); });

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
    await waitFor(() => expect(resetServer).toHaveBeenCalledTimes(1));
    expect(respond).toHaveBeenCalledExactlyOnceWith("console-run", "cancel");
    // Cancellation, answer and Show-all extend this same run; reveal identity must not restart.
    expect(useRevealedHops.mock.calls.some(([options]) => options.runKey === "console-run")).toBe(true);
    expect(useRevealedHops.mock.calls.map(([options]) => options.runKey)).not.toContain("console-run:parked");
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
    fireEvent.click(screen.getByRole("button", { name: /^Expand step 1\b/ }));
    expect(document.body).not.toHaveTextContent("fake-wire-token");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(document.body).not.toHaveTextContent("fake-wire-token");
  });
});
