import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, within, waitFor } from "@testing-library/react";
import App from "./App.jsx";
import { workspaceId } from "./workspace.js";

// React Flow needs real DOM measuring; the header test never draws a diagram, so a stub is enough.
vi.mock("@xyflow/react", async () => ({
  Position: {}, MarkerType: {}, Handle: () => null, Background: () => null, Controls: () => null, ReactFlowProvider: ({ children }) => children,
  useReactFlow: () => ({ fitView: () => {} }), useNodesState: (i) => [i, () => {}, () => {}], useEdgesState: (i) => [i, () => {}, () => {}], ReactFlow: () => null,
}));

// Criterion 28: Shelf comes from the header catalogue; verification belongs on the Shelf itself,
// never as an extra customer-facing header control.
beforeEach(() => { window.location.hash = ""; });
afterEach(() => { cleanup(); });

const mark = (status, label, extra = {}) => ({ status, label, note: "", updatedAt: "2026-11-15", source: "shipped", ...extra });
const DIAGRAM = { schema: "diagram-studio/1", id: "elicitation-actors", title: "Who talks to whom", groups: { person: { label: "p", color: "dark" } }, nodes: [{ id: "person", label: "Person", group: "person", x: 0, y: 40 }], edges: [] };
const SPEC = { protocol: "2025-11-25", read: "2026-10-22", pages: [], notRead: [], draftDifferences: [], findings: {} };
const INFO = { mode: "mock", source: "mock", realAvailable: false, realReason: "x", modes: ["mock", "live"], live: { available: false, reason: "x" }, simulated: true };
function mockShelf(payload) {
  const calls = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {} });
    const clean = url.split("?")[0];
    const body = clean === "/api/shelf" ? payload : clean === "/api/scenarios" ? { scenarios: [] } : clean === "/api/diagram" ? DIAGRAM : clean === "/api/spec" ? SPEC : clean === "/api/info" ? INFO : clean === "/api/talk-track" ? { talkTrack: [] } : {};
    return { ok: true, status: 200, json: async () => body };
  });
  return calls;
}

describe("the standard Shelf catalogue control", () => {
  it("renders Shelf once through the shared prop, with no verification badge in the customer-facing bar", async () => {
    const calls = mockShelf({ shelfUrl: "http://shelf.example", demos: [{ id: "other-lab", verification: mark("in-progress", "In progress") }, { id: "mcp-elicitation-lab", verification: mark("verified", "Verified", { note: "Every scenario run on the mock" }) }] });
    render(<App />);
    const bar = within(await screen.findByTestId("top-menu"));
    expect(await bar.findByRole("link", { name: "Shelf" })).toHaveAttribute("href", "http://shelf.example");
    expect(bar.queryByText("Verified")).toBeNull();
    expect(bar.queryByText("In progress")).toBeNull();
    expect(document.querySelectorAll(".verify")).toHaveLength(0);
    const shelfCalls = calls.filter((c) => c.url === "/api/shelf");
    expect(shelfCalls).toHaveLength(1);
    expect(shelfCalls[0].headers["x-workspace"]).toBe(workspaceId());
  });

  it("shows nothing when the lab is opened on its own port ({ shelfUrl } only) or the shelf has no mark for it", async () => {
    for (const payload of [{ shelfUrl: "http://shelf.example" }, { shelfUrl: "http://shelf.example", demos: [{ id: "mcp-elicitation-lab", verification: null }] }, { shelfUrl: "http://shelf.example", demos: [{ id: "mcp-elicitation-lab", verification: mark("none", "") }] }]) {
      mockShelf(payload);
      const { unmount } = render(<App />);
      const bar = within(await screen.findByTestId("top-menu"));
      await waitFor(() => expect(bar.getByRole("link", { name: "Shelf" })).toBeInTheDocument()); // the shelf answered, and still no badge
      expect(document.querySelector(".verify")).toBeNull();
      unmount();
    }
  });
});
