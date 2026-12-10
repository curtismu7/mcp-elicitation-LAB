// Browser-found integration regression: the real reveal hook must resume after a parked form
// is answered. The main Details suite replaces this hook with an already-complete stub.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AgentRunTab from "../AgentRunTab.jsx";
import { forgetWorkspace } from "../workspace.js";

const PARKED = {
  id: "resume-run", scenarioId: "form-accept-real", status: "awaiting_user", source: "real",
  pending: { kind: "form", mode: "form", server: { name: "Local SDK", version: "1" }, message: "Book a table.", buttons: ["accept", "decline", "cancel"], errors: null,
    fields: [{ name: "partySize", label: "Party size", kind: "number", required: true, default: 2, min: 1, max: 12 }],
    requestedSchema: { type: "object", properties: { partySize: { type: "integer" } }, required: ["partySize"] }, compliance: [] },
  transcript: [
    { n: 1, dir: "client→server", kind: "request", method: "tools/call", json: { id: 1, method: "tools/call" } },
    { n: 2, dir: "server→client", kind: "request", method: "elicitation/create", json: { id: 2, method: "elicitation/create", params: { mode: "form" } } },
  ], outcome: null,
};
const DONE = {
  ...PARKED, status: "done", pending: null, outcome: "Booked 4 at Harbour Grill.",
  transcript: [...PARKED.transcript,
    { n: 3, dir: "client→server", kind: "response", json: { id: 2, result: { action: "accept", content: { partySize: 4 } } } },
    { n: 4, dir: "server→client", kind: "response", json: { id: 1, result: { content: [{ type: "text", text: "Booked 4 at Harbour Grill." }] } } }],
};

afterEach(() => { cleanup(); forgetWorkspace(); sessionStorage.clear(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Agent + Evidence real reveal integration", () => {
  it("completes the recorded answer immediately after Show all steps at a parked elicitation", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubEnv("MODE", "production");
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    let completed = false;
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const path = String(url);
      if (path === "/api/info") return { ok: true, json: async () => ({ source: "real" }) };
      if (path === "/api/runs") return { ok: true, json: async () => PARKED };
      if (path === "/api/runs/resume-run/respond") { completed = true; return { ok: true, json: async () => DONE }; }
      throw new Error(`unexpected request: ${path}`);
    }));
    sessionStorage.removeItem("agentRun.console:mcp-elicitation-lab");
    render(<AgentRunTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("agent-details")).toBeInTheDocument());
    const input = screen.getByTestId("composer-input");
    fireEvent.change(input, { target: { value: "Show my trip" } });
    fireEvent.submit(input.closest("form"));
    await waitFor(() => expect(screen.getByTestId("chat-elicit")).toBeInTheDocument());
    fireEvent.click(await screen.findByTestId("skip-reveal"));
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("2 of 2 hops");

    fireEvent.click(screen.getByRole("button", { name: "Submit (accept)" }));
    await waitFor(() => expect(completed).toBe(true));
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Booked 4"));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });

    expect(screen.getByTestId("evidence-count")).toHaveTextContent("5 of 5 hops");
    expect(screen.getByTestId("save-run")).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("turn")).toHaveTextContent("PERMIT");
  });
});
