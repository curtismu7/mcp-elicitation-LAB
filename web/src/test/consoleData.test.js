import { describe, expect, it } from "vitest";
import {
  CONSOLE_PROMPT_GROUPS,
  caseFor,
  consoleDataOf,
  consoleTraceOf,
  promptOf,
} from "../consoleData.js";

const REAL_RUN = {
  id: "real-1",
  scenarioId: "form-accept-real",
  status: "done",
  source: "real",
  outcome: "Booked 4 at Harbour Grill. Real SDK wire.",
  api_key: "not-a-secret",
  access_token: "not-a-secret",
  transcript: [
    { n: 1, dir: "client→server", kind: "request", method: "tools/call", json: { id: 1, method: "tools/call", params: {} } },
    { n: 2, dir: "person", kind: "ui", json: { action: "accept" } },
    { n: 3, dir: "client→server", kind: "response", json: { id: 99, result: { action: "accept", content: { partySize: 4, api_key: "not-a-secret" } } } },
    { n: 4, dir: "server→client", kind: "response", traceparent: "00-11111111111111111111111111111111-2222222222222222-01", json: { id: 1, result: { content: [{ type: "text", text: "Booked 4 at Harbour Grill." }] } } },
  ],
};
const mockRun = () => ({ ...structuredClone(REAL_RUN), id: "mock-1", scenarioId: "form-accept", source: "mock", outcome: "Booked 4 at Harbour Grill." });

describe("Console prompt data", () => {
  it("keeps the five existing prompts verbatim in their existing groups", () => {
    expect(CONSOLE_PROMPT_GROUPS).toEqual([
      { label: "Runs here", items: [
        { id: "form-accept-real", text: "Show my trip", stops: false },
        { id: "url-create-real", text: "Store my API key", stops: false },
        { id: "bad-leaky-url-real", text: "Replay that credential an hour later", stops: true },
      ] },
      { label: "Try a case that stops", items: [
        { id: "bad-password-real", text: "Ask me for my password in a form", stops: false },
        { id: "form-only-refusal-real", text: "Ask for URL mode with a form-only client", stops: false },
      ] },
    ]);
    for (const group of CONSOLE_PROMPT_GROUPS) for (const item of group.items) {
      expect(promptOf({ id: item.id })).toBe(item.text);
      expect(caseFor(item.text)).toBe(item.id);
    }
    expect(caseFor("Store my API key and show my trip")).toBeNull();
    for (const text of [
      "Show my trip and store something",
      "Ask for URL mode and show my trip",
      "Store my API key and delete my trip",
    ]) expect(caseFor(text), text).toBeNull();
    expect(caseFor("tell me a joke")).toBeNull();
  });
});

describe("run-backed Console data", () => {
  it.each([
    ["Mock", mockRun(), "mock", true],
    ["Real local SDK", REAL_RUN, "real", false],
  ])("%s uses recorded protocol messages, including their provenance", (_mode, run, source, mock) => {
    const data = consoleDataOf(run);
    expect(data.source).toBe(source);
    expect(data.hops.length).toBeGreaterThan(0);
    expect(data.hops.every((hop) => hop.source === source && hop.mock === mock)).toBe(true);
    expect(data.trace.map((entry) => entry.n)).toEqual([1, 3, 4]);
    expect(data.trace.every((entry) => entry.source === source && entry.kind !== "agent-reply")).toBe(true);
    expect(data.hops.find((hop) => hop.n === 4).traceparent).toBe(data.trace.find((entry) => entry.n === 4).traceparent);
    expect(data.outcome).toBe("PERMIT");
    expect(data.reply.text).toContain("Booked 4");
    expect(JSON.stringify(data)).not.toContain("not-a-secret");
  });

  it("uses the shared token reader and gives a truthful empty-token state", () => {
    expect(consoleDataOf(REAL_RUN)).toMatchObject({ tokens: [], tokensEmpty: "No token has been carried yet. Run a use case and each token appears here as soon as a step carries it." });
    expect(consoleDataOf(null)).toMatchObject({ source: null, status: null, hops: [], trace: [], tokens: [], reply: null });
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ iss: "https://mock.example", scope: "read" })).toString("base64url");
    const run = mockRun();
    run.transcript[0].json.params.access_token = `${header}.${payload}.`;
    expect(consoleDataOf(run).tokens[0]).toMatchObject({ raw: `${header}.${payload}.`, payload: { iss: "https://mock.example", scope: "read" } });
  });

  it("redacts opaque tokens and write-only keys embedded in Real MCP TextBlocks", () => {
    const run = structuredClone(REAL_RUN);
    const secret = "access_token=opaque-secret; api_key=secret-value; password=hunter2";
    run.transcript.at(-1).json.result.content[0].text = secret;
    run.outcome = secret;
    const data = consoleDataOf(run);
    for (const value of [data.trace, data.hops, data.reply]) {
      expect(JSON.stringify(value)).not.toContain("opaque-secret");
      expect(JSON.stringify(value)).not.toContain("secret-value");
      expect(JSON.stringify(value)).not.toContain("hunter2");
    }
    expect(data.trace.at(-1).json.result.content[0].text).toContain("access_token=[redacted]");
    expect(data.trace.at(-1).json.result.content[0].text).toContain("api_key=<hidden>");
    const mock = mockRun();
    mock.transcript.at(-1).json.result.content[0].text = "access_token=mock-teaching-value";
    expect(consoleTraceOf(mock).at(-1).json.result.content[0].text).toContain("access_token=mock-teaching-value");
  });

  it("parks with only recorded protocol messages and no completed reply", () => {
    const data = consoleDataOf({ ...REAL_RUN, status: "awaiting_user", outcome: null, transcript: REAL_RUN.transcript.slice(0, 2) });
    expect(data.status).toBe("awaiting_user");
    expect(data.reply).toBeNull();
    expect(data.hops).toHaveLength(1);
    expect(data.trace).toHaveLength(1);
  });

  it("does not invent a completion for an uncorrelated terminal response", () => {
    const run = { ...REAL_RUN, transcript: structuredClone(REAL_RUN.transcript) };
    run.transcript.at(-1).json.id = 2;
    const data = consoleDataOf(run);
    expect(data.outcome).toBe("ERROR");
    expect(data.reply).toMatchObject({ outcome: "ERROR", who: "Lab server" });
    expect(data.hops.at(-1)).toMatchObject({ verdict: "error", title: "The answer" });
  });

  it("trace rows retain their recorded direction, kind, method and JSON", () => {
    expect(consoleTraceOf(REAL_RUN)[0]).toMatchObject({ n: 1, dir: "client→server", kind: "request", method: "tools/call", json: REAL_RUN.transcript[0].json });
  });
});
