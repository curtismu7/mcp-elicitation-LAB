import { beforeEach, describe, expect, it, vi } from "vitest";
import { getInfo, postMode, resetServer, startRun } from "./api.js";
import { forgetWorkspace, workspaceChange, workspaceFetch, workspaceGeneration, workspaceIncarnation, workspaceReset } from "./workspace.js";

const reply = (body, generation, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", "x-workspace-generation": String(generation) },
});

beforeEach(() => { forgetWorkspace(); sessionStorage.clear(); });

describe("workspace generations", () => {
  it("stamps Reset with the learned version and never lets an older reply move it back", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, method: init?.method ?? "GET", headers: init?.headers ?? {} });
      if (url === "/api/info") return reply({ source: "mock", mode: "mock", generation: 0 }, 0);
      if (url === "/api/reset") return reply({ reset: true, generation: 1 }, 1);
      return reply({}, 1);
    });
    await getInfo();
    await resetServer();
    expect(workspaceGeneration()).toBe(1);
    expect(calls.filter(({ url, method }) => url === "/api/reset" && method === "POST")).toHaveLength(1);
    expect(calls.at(-1).headers["If-Workspace-Generation"]).toBe("0");
    await workspaceFetch("/api/runs");
    expect(workspaceGeneration()).toBe(1);
  });

  it("queues prompt writes behind a pending Reset and lets later prompts learn the committed generation", async () => {
    let finishReset;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      const headers = init?.headers ?? {};
      calls.push({ url, headers });
      if (url === "/api/reset") return new Promise((resolve) => { finishReset = () => resolve(reply({ reset: true, generation: 1 }, 1)); });
      if (url === "/api/info") return reply({ source: "real", mode: "real", generation: 0 }, 0);
      if (url === "/api/runs") {
        if (headers["X-Workspace-Generation"] === "0") return reply({ error: "workspace_reset" }, 1, 409);
        return reply({ id: `after-reset-${calls.filter((call) => call.url === url).length}`, status: "awaiting_user" }, 1, 201);
      }
      if (url === "/api/mode") return reply({ source: "real" }, Number(headers["X-Workspace-Generation"]));
      throw new Error(`unexpected ${url}`);
    });
    const resetting = resetServer();
    const first = (async () => { await getInfo(); return startRun({ scenarioId: "form-accept-real" }); })();
    const second = startRun({ scenarioId: "url-create-real" });
    await vi.waitFor(() => expect(calls.some(({ url }) => url === "/api/reset")).toBe(true));
    expect(calls.filter(({ url }) => url === "/api/runs")).toHaveLength(0);
    finishReset();
    await expect(resetting).resolves.toMatchObject({ generation: 1 });
    await expect(first).resolves.toMatchObject({ id: "after-reset-1" });
    await expect(second).resolves.toMatchObject({ id: "after-reset-2" });
    expect(calls.filter(({ url }) => url === "/api/runs").every(({ headers }) => headers["X-Workspace-Generation"] === "1")).toBe(true);
  });

  it("a failed Reset releases the UI's outer holder and a prompt starts after a fresh authoritative read", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/info") return reply({ source: "real", mode: "real", generation: 1 }, 1);
      if (url === "/api/reset") return reply({ error: "reset_failed" }, 1, 503);
      if (url === "/api/runs") return reply({ id: "after-failed-reset", status: "done" }, 1, 201);
      throw new Error(`unexpected ${url}`);
    });
    const outerSettled = workspaceReset();
    const resetting = resetServer().catch(() => null);
    const started = startRun({ scenarioId: "form-accept-real" });
    await expect(resetting).resolves.toBeNull();
    outerSettled();
    await expect(started).resolves.toMatchObject({ id: "after-failed-reset" });
    expect(calls.map(({ url }) => url).filter((url) => url === "/api/info").length).toBeGreaterThan(0);
    expect(calls.find(({ url }) => url === "/api/runs").headers["X-Workspace-Generation"]).toBe("1");
  });

  it("an old pre-Reset info read cannot validate stale generation headers after Reset", async () => {
    let finishOldInfo;
    let finishReset;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/reset") return new Promise((resolve) => { finishReset = resolve; });
      if (url === "/api/info") return calls.filter(({ url: seen }) => seen === url).length === 1
        ? new Promise((resolve) => { finishOldInfo = resolve; })
        : reply({ generation: 1 }, 1);
      if (url === "/api/runs") return reply({ id: "after-old-read", status: "done" }, 1, 201);
      throw new Error(`unexpected ${url}`);
    });
    const oldRead = getInfo();
    const resetting = resetServer();
    const started = startRun({ scenarioId: "form-accept-real" });
    await vi.waitFor(() => expect(finishOldInfo).toBeTypeOf("function"));
    await vi.waitFor(() => expect(finishReset).toBeTypeOf("function"));
    finishReset(reply({ reset: true, generation: 1 }, 1));
    await resetting;
    finishOldInfo(reply({ generation: 0 }, 0));
    await oldRead;
    await expect(started).resolves.toMatchObject({ id: "after-old-read" });
    expect(calls.find(({ url }) => url === "/api/runs").headers["X-Workspace-Generation"]).toBe("1");
    expect(calls.filter(({ url }) => url === "/api/info").length).toBeGreaterThan(1);
  });

  it("a refused pre-reset mode write is never retried; the current mode is read instead", async () => {
    const calls = [];
    let acknowledge;
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/mode") return new Promise((resolve) => {
        acknowledge = () => resolve(reply({ error: "workspace_reset" }, 1, 409));
      });
      if (url === "/api/reset") return reply({ reset: true, generation: 1 }, 1);
      if (url === "/api/info") return reply({ source: "mock", mode: "mock", generation: 0 }, 0);
      throw new Error(`unexpected request: ${url}`);
    });
    const oldMode = postMode("real");
    await vi.waitFor(() => expect(calls.some(({ url }) => url === "/api/mode")).toBe(true));
    expect(calls.find(({ url }) => url === "/api/mode").headers["X-Workspace-Generation"]).toBe("0");
    await resetServer();
    acknowledge();
    await expect(oldMode).resolves.toMatchObject({ source: "mock", generation: 0 });
    expect(calls.filter(({ url, headers }) => url === "/api/mode" && headers["content-type"])).toHaveLength(1);
  });

  it("an obsolete mode choice reads current state rather than selecting Real again", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/mode") return reply({ error: "stale_mode", reason: "A newer mode choice superseded this one." }, 0, 409);
      if (url === "/api/info") return reply({ source: "mock", mode: "mock" }, 0);
      throw new Error(`unexpected request: ${url}`);
    });
    await expect(postMode("real")).resolves.toMatchObject({ source: "mock", mode: "mock" });
    expect(calls.map(({ url }) => url)).toEqual(["/api/info", "/api/mode", "/api/info"]);
    expect(calls.find(({ url }) => url === "/api/mode").headers["X-Workspace-Change"]).toBe("1");
  });

  it("Reset adopts a recreated server incarnation, then a prompt succeeds", async () => {
    sessionStorage.setItem("mel.workspace", "w-recreated");
    sessionStorage.setItem("mcp-elicitation-workspace-generation", "1");
    sessionStorage.setItem("mcp-elicitation-workspace-incarnation", "a".repeat(32));
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      const token = "b".repeat(32);
      if (url === "/api/info") {
        // The replacement token must be observed by Start over itself, not supplied by an old read.
        const response = calls.filter((call) => call.url === url).length === 2
          ? reply({ source: "mock", mode: "mock", generation: 0 }, 0)
          : reply({ source: "mock", mode: "mock", generation: 1 }, 1);
        response.headers.set("x-workspace-incarnation", token);
        return response;
      }
      if (url === "/api/reset") {
        expect(init.headers["X-Workspace-Previous-Incarnation"]).toBe("a".repeat(32));
        expect(init.headers["X-Workspace-Observed-Incarnation"]).toBe("b".repeat(32));
        const response = reply({ reset: true, recreated: true, generation: 1 }, 1);
        response.headers.set("x-workspace-incarnation", "c".repeat(32));
        return response;
      }
      if (url === "/api/runs") {
        expect(init.headers["X-Workspace-Generation"]).toBe("1");
        return reply({ id: "after-restart", status: "done", generation: 1 }, 1, 201);
      }
      throw new Error(`unexpected ${url}`);
    });
    await getInfo();
    expect(workspaceGeneration()).toBe(1);
    await expect(resetServer()).resolves.toMatchObject({ recreated: true, generation: 1 });
    await expect(startRun({ scenarioId: "form-accept" })).resolves.toMatchObject({ id: "after-restart" });
    expect(calls.filter(({ url }) => url === "/api/reset")).toHaveLength(1);
    expect(calls.at(-1).headers["X-Workspace-Generation"]).toBe("1");
  });

  it("Start over discovers a restarted incarnation without waiting for an old pre-Reset read", async () => {
    sessionStorage.setItem("mel.workspace", "w-held-recovery");
    sessionStorage.setItem("mcp-elicitation-workspace-generation", "5");
    sessionStorage.setItem("mcp-elicitation-workspace-incarnation", "a".repeat(32));
    let finishOldRead;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/info" && calls.filter((call) => call.url === url).length === 1) {
        return new Promise((resolve) => { finishOldRead = () => { const response = reply({ generation: 5 }, 5); response.headers.set("x-workspace-incarnation", "a".repeat(32)); resolve(response); }; });
      }
      if (url === "/api/info") { const response = reply({ generation: 0 }, 0); response.headers.set("x-workspace-incarnation", "b".repeat(32)); return response; }
      if (url === "/api/reset") {
        expect(init.headers["X-Workspace-Previous-Incarnation"]).toBe("a".repeat(32));
        expect(init.headers["X-Workspace-Observed-Incarnation"]).toBe("b".repeat(32));
        const response = reply({ reset: true, recreated: true, generation: 1 }, 1);
        response.headers.set("x-workspace-incarnation", "c".repeat(32));
        return response;
      }
      throw new Error(`unexpected ${url}`);
    });
    const oldRead = getInfo();
    await vi.waitFor(() => expect(finishOldRead).toBeTypeOf("function"));
    await expect(resetServer()).resolves.toMatchObject({ recreated: true, generation: 1 });
    expect(workspaceGeneration()).toBe(1);
    expect(calls.at(-1).url).toBe("/api/reset");
    finishOldRead();
    await oldRead;
    expect(workspaceGeneration()).toBe(1);
  });

  it("a failed Reset cannot roll back a retained generation through an incarnation change", async () => {
    sessionStorage.setItem("mel.workspace", "w-refused-recovery");
    sessionStorage.setItem("mcp-elicitation-workspace-generation", "4");
    sessionStorage.setItem("mcp-elicitation-workspace-incarnation", "a".repeat(32));
    globalThis.fetch = vi.fn(async (url) => {
      const response = url === "/api/reset"
        ? reply({ error: "workspace_reset" }, 0, 409)
        : reply({ generation: 0 }, 0);
      response.headers.set("x-workspace-incarnation", "b".repeat(32));
      if (!["/api/reset", "/api/info"].includes(url)) throw new Error(`unexpected ${url}`);
      return response;
    });
    await expect(resetServer()).rejects.toMatchObject({ code: "workspace_reset" });
    expect(workspaceGeneration()).toBe(4);
  });

  it("an ordinary response claiming recreation cannot lower the generation", async () => {
    sessionStorage.setItem("mel.workspace", "w-forged-recovery");
    sessionStorage.setItem("mcp-elicitation-workspace-generation", "7");
    sessionStorage.setItem("mcp-elicitation-workspace-incarnation", "a".repeat(32));
    globalThis.fetch = vi.fn(async () => {
      const response = reply({ generation: 0, recreated: true }, 0);
      response.headers.set("x-workspace-incarnation", "b".repeat(32));
      return response;
    });
    await getInfo();
    expect(workspaceGeneration()).toBe(7);
    expect(workspaceIncarnation()).toBe("a".repeat(32));
    expect(workspaceChange()).toBe(0);
  });

  it("a quick mode choice after reload learns the persisted server counter before stamping", async () => {
    sessionStorage.setItem("mel.workspace", "w-reloaded");
    sessionStorage.setItem("mcp-elicitation-workspace-generation", "0");
    const calls = [];
    let finishInfo;
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/info") return new Promise((resolve) => {
        finishInfo = () => {
          const response = reply({ source: "mock", mode: "mock", generation: 0 }, 0);
          response.headers.set("x-workspace-change", "14");
          resolve(response);
        };
      });
      if (url === "/api/mode") {
        expect(init.headers["X-Workspace-Change"]).toBe("15");
        const response = reply({ source: "real", mode: "real", generation: 0 }, 0);
        response.headers.set("x-workspace-change", init.headers["X-Workspace-Change"]);
        return response;
      }
      throw new Error(`unexpected request: ${url}`);
    });
    const choice = postMode("real");
    await vi.waitFor(() => expect(finishInfo).toBeTypeOf("function"));
    finishInfo();
    await expect(choice).resolves.toMatchObject({ source: "real", mode: "real" });
    expect(calls.map(({ url }) => url)).toEqual(["/api/info", "/api/mode"]);
    expect(calls[1].headers["X-Workspace-Generation"]).toBe("0");
  });

  it("a held older mode write keeps its smaller allocated change number", async () => {
    let finishReset;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/reset") return new Promise((resolve) => { finishReset = () => resolve(reply({ reset: true, generation: 1 }, 1)); });
      if (url === "/api/mode") return reply({ source: JSON.parse(init.body).source }, Number(init.headers["X-Workspace-Generation"]));
      if (url === "/api/info") return reply({ generation: Number(init.headers["x-workspace-generation"]) || 1 }, Number(init.headers["x-workspace-generation"]) || 1);
      throw new Error(`unexpected request: ${url}`);
    });
    const resetting = resetServer();
    const older = postMode("real");
    const newer = postMode("mock");
    await vi.waitFor(() => expect(finishReset).toBeTypeOf("function"));
    finishReset();
    await Promise.all([resetting, older, newer]);
    const choices = calls.filter(({ url }) => url === "/api/mode");
    expect(choices[0].headers["X-Workspace-Change"]).toBe("1");
    expect(choices[1].headers["X-Workspace-Change"]).toBe("2");
  });

  it("a post-Reset mode caller reuses the allocated id, never adds a third", async () => {
    let finishReset;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/reset") return new Promise((resolve) => { finishReset = () => resolve(reply({ reset: true, generation: 1 }, 1)); });
      if (url === "/api/info") return reply({ source: "mock", mode: "mock" }, 1);
      if (url === "/api/mode") return reply({ error: "workspace_reset" }, 0, 409);
      throw new Error(`unexpected request: ${url}`);
    });
    const older = postMode("real");
    const resetting = resetServer();
    const newer = postMode("mock");
    await vi.waitFor(() => expect(finishReset).toBeTypeOf("function"));
    finishReset();
    await Promise.all([older, resetting, newer]);
    const choices = calls.filter(({ url }) => url === "/api/mode");
    expect(choices.map(({ headers }) => headers["X-Workspace-Change"])).toEqual(["1", "2"]);
    expect(choices[0].headers["X-Workspace-Generation"]).toBe("0");
  });

  it("a pre-Reset write waiting for synchronization never resumes with the new generation", async () => {
    let finishOldInfo;
    let finishReset;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/info") return calls.filter(({ url: seen }) => seen === url).length === 1
        ? new Promise((resolve) => { finishOldInfo = () => resolve(reply({ source: "mock", mode: "mock", generation: 0 }, 0)); })
        : reply({ source: "mock", mode: "mock", generation: 0 }, 0);
      if (url === "/api/reset") return new Promise((resolve) => { finishReset = () => resolve(reply({ reset: true, generation: 1 }, 1)); });
      if (url === "/api/runs") {
        if (init?.headers?.["X-Workspace-Generation"] === "0") return reply({ error: "workspace_reset", message: "Reset superseded this write." }, 1, 409);
        return reply({ id: "incorrectly-relabelled", status: "done" }, 1, 201);
      }
      throw new Error(`unexpected ${url}`);
    });
    const oldWrite = startRun({ scenarioId: "form-accept-real" });
    await vi.waitFor(() => expect(finishOldInfo).toBeTypeOf("function"));
    const resetting = resetServer();
    await vi.waitFor(() => expect(finishReset).toBeTypeOf("function"));
    finishReset();
    await resetting;
    finishOldInfo();
    await expect(oldWrite).rejects.toMatchObject({ code: "workspace_reset" });
    const writes = calls.filter(({ url }) => url === "/api/runs");
    expect(writes).toHaveLength(1);
    expect(writes[0].headers["X-Workspace-Generation"]).toBe("0");
  });

  it("a post-Reset write can synchronize again after an old caller is fenced", async () => {
    let finishReset;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/reset") return new Promise((resolve) => { finishReset = () => resolve(reply({ reset: true, generation: 1 }, 1)); });
      if (url === "/api/info") return reply({ source: "mock", mode: "mock", generation: 1 }, 1);
      if (url === "/api/runs") return reply({ id: "successor", status: "done", generation: 1 }, 1, 201);
      throw new Error(`unexpected ${url}`);
    });
    const resetting = resetServer();
    const successor = startRun({ scenarioId: "form-accept-real" });
    await vi.waitFor(() => expect(finishReset).toBeTypeOf("function"));
    finishReset();
    await resetting;
    await expect(successor).resolves.toMatchObject({ id: "successor" });
    expect(calls.find(({ url }) => url === "/api/runs").headers["X-Workspace-Generation"]).toBe("1");
  });

  it("restores the persisted generation and gates the first stamped write on current info", async () => {
    sessionStorage.setItem("mel.workspace", "w-restored");
    sessionStorage.setItem("mcp-elicitation-workspace-generation", "0");
    let finishInfo;
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init?.headers ?? {} });
      if (url === "/api/info") return new Promise((resolve) => { finishInfo = () => resolve(reply({ source: "mock", generation: 1 }, 1)); });
      if (url === "/api/runs") return reply({ id: "current" }, 1, 201);
      throw new Error(`unexpected ${url}`);
    });
    const started = startRun({ scenarioId: "form-accept-real" });
    await Promise.resolve();
    expect(calls.map(({ url }) => url)).toEqual(["/api/info"]);
    finishInfo();
    await started;
    expect(calls.map(({ url }) => url)).toEqual(["/api/info", "/api/runs"]);
    expect(calls[1].headers["X-Workspace-Generation"]).toBe("1");
    expect(calls[1].headers["x-workspace"]).toBe("w-restored");
  });

  it("a lost Reset response forces the next write to read the committed generation", async () => {
    globalThis.fetch = vi.fn(async () => reply({ source: "mock", generation: 0 }, 0));
    await getInfo();
    workspaceReset({ pending: false });
    globalThis.fetch = vi.fn(async (url, init) => {
      if (url === "/api/info") return reply({ source: "mock", generation: 1 }, 1);
      if (url === "/api/runs") {
        expect(init.headers["X-Workspace-Generation"]).toBe("1");
        return reply({ id: "after-reset" }, 1, 201);
      }
      throw new Error(`unexpected ${url}`);
    });
    await startRun({ scenarioId: "form-accept-real" });
    expect(workspaceGeneration()).toBe(1);
  });

  it("shares one pending generation read and never writes while unavailable", async () => {
    let finishInfo;
    const calls = [];
    globalThis.fetch = vi.fn(async (url) => {
      calls.push(url);
      if (url === "/api/info") return new Promise((resolve) => { finishInfo = () => resolve(reply({ source: "mock", generation: 1 }, 1)); });
      return reply({ id: "current" }, 1);
    });
    const started = startRun({ scenarioId: "form-accept-real" });
    await Promise.resolve();
    await Promise.resolve();
    finishInfo();
    await started;
    expect(calls).toEqual(["/api/info", "/api/runs"]);
    globalThis.fetch = vi.fn(async () => { calls.push("network-failure"); throw new Error("offline"); });
    workspaceReset({ pending: false });
    await expect(startRun({ scenarioId: "form-accept-real" })).rejects.toMatchObject({ code: "workspace_unavailable" });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("persists a learned generation for a future page in the same workspace", async () => {
    globalThis.fetch = vi.fn(async () => reply({ generation: 4 }, 4));
    await getInfo();
    expect(workspaceGeneration()).toBe(4);
    expect(sessionStorage.getItem("mcp-elicitation-workspace-generation")).toBe("4");
  });
});
