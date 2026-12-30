// @vitest-environment node
import { createHmac } from "node:crypto";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { handlers, readFile } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  readFile: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { isPackaged: false, getAppPath: () => "/test", getPreferredSystemLanguages: () => [], on: vi.fn() },
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) => handlers.set(name, handler),
    on: vi.fn(),
  },
}));
vi.mock("fs/promises", () => ({ readFile }));
vi.mock("fs", () => ({ existsSync: () => true }));
vi.mock("child_process", () => ({
  execFile: (_bin: string, _args: string[], _opts: unknown, done: (err: null, data: string) => void) =>
    done(null, '{"version":"test"}'),
}));

const apiUrl = "https://example.test";
const rendererUrl = "file:///app/renderer/index.html";
const userId = "64be9e7f-3162-485b-8758-1f89bdb8caa1";
const workspaceId = "08ef8207-a260-459f-8f90-5920221f89f1";
const task = {
  id: "a2da7066-2fd3-4a04-b9ac-d5ef91467516",
  agentId: "1fda4e54-df83-433c-988b-4440861c9fa2",
  provider: "codex", model: "model-1", requestedLevel: "high", actualLevel: "",
  stage: "running", tool: "exec_command", toolMs: 123, elapsedMs: 125, inactiveMs: 1,
  startupMs: 1, firstOutputMs: null, supplement: "none", supplementMs: null, alerts: [],
};
const input = { workspaceId, userId, taskIds: [task.id], alerts: true };
const health = { status: "running", pid: 17, profile: "desktop-example.test", server_url: apiUrl, workspaces: [{ id: workspaceId }] };
const token = "mul_test-only";
const unavailable = { status: "unavailable" };
const ok = { status: "ok", tasks: [task] };
const fetchMock = vi.fn<typeof fetch>();

async function setup() {
  const session: { userId: string | null; workspaceId: string | null } = { userId, workspaceId };
  const frame = { url: rendererUrl };
  const sender = { mainFrame: frame, send: vi.fn() };
  const event = { sender, senderFrame: frame };
  const window = { isDestroyed: () => false, webContents: sender } as unknown as BrowserWindow;
  const profile = { userId, config: { server_url: apiUrl, token } };
  readFile.mockImplementation(async (path: string) => {
    if (path.endsWith(".desktop-user-id")) return profile.userId;
    if (path.endsWith("daemon.port")) return JSON.stringify({ pid: 17, port: 40001 });
    return JSON.stringify(profile.config);
  });
  fetchMock.mockImplementation(async (url) => Response.json(String(url).endsWith("/health") ? health : ok));
  const { setupDaemonManager } = await import("./daemon-manager");
  setupDaemonManager(() => window, () => [window], { monitor: { rendererUrl, apiUrl, session: () => session } });
  await handlers.get("daemon:is-cli-installed")!({});
  await handlers.get("daemon:set-target-api-url")!({}, apiUrl);
  if (process.env.MULTICA_PREVIEW_READ_ONLY !== "1") {
    expect(await handlers.get("daemon:get-status")!({})).toMatchObject({ state: "running" });
  }
  fetchMock.mockClear();
  readFile.mockClear();
  const monitor = (request: unknown = input) => handlers.get("daemon:get-monitor")?.(event, request);
  return { monitor, profile, event, session };
}

describe("daemon monitor IPC", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("MULTICA_PREVIEW_READ_ONLY", "0");
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    handlers.clear();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("signs only the scoped loopback POST and returns requested tasks", async () => {
    const { monitor } = await setup();
    vi.spyOn(Date, "now").mockReturnValue(1781020304050);
    fetchMock.mockResolvedValueOnce(Response.json(health)).mockResolvedValueOnce(Response.json({
      ...ok, tasks: [task, { ...task, id: task.agentId }],
    }));
    expect(await monitor()).toEqual(ok);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, "http://127.0.0.1:40001/health", expect.objectContaining({ redirect: "error" }));
    const body = JSON.stringify({ workspaceId, taskIds: [task.id], alerts: true, at: Date.now() });
    const signature = createHmac("sha256", token).update("multica-monitor-v1\n" + body).digest("hex");
    expect(fetchMock).toHaveBeenNthCalledWith(2, "http://127.0.0.1:40001/desktop/task-monitor", expect.objectContaining({
      method: "POST", redirect: "error", body, signal: expect.any(AbortSignal),
      headers: { "Content-Type": "application/json", "X-Multica-Monitor": signature },
    }));
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(token);
  });

  it("keeps context-window model tags and cannot expand an empty task scope", async () => {
    const { monitor } = await setup();
    const variant = { ...ok, tasks: [{ ...task, provider: "claude", model: "claude-opus-5[1m]" }] };
    fetchMock.mockResolvedValueOnce(Response.json(health)).mockResolvedValueOnce(Response.json(variant));
    expect(await monitor()).toEqual(variant);
    expect(await monitor({ ...input, taskIds: [], alerts: false })).toEqual({ status: "ok", tasks: [] });
  });

  it("rejects arbitrary payloads, invalid identifiers and scope mismatches before I/O", async () => {
    const { monitor, event, session } = await setup();
    for (const request of [
      null, { ...input, url: "https://example.invalid" }, { ...input, alerts: 1 },
      { ...input, taskIds: Array(513).fill(task.id) }, { ...input, taskIds: ["bad"] },
      { ...input, userId: task.id }, { ...input, workspaceId: task.id },
    ]) expect(await monitor(request)).toEqual(unavailable);
    session.userId = null;
    expect(await monitor()).toEqual(unavailable);
    session.userId = userId;
    session.workspaceId = null;
    expect(await monitor()).toEqual(unavailable);
    session.workspaceId = workspaceId;
    event.senderFrame.url = "https://foreign.test";
    expect(await monitor()).toEqual(unavailable);
    event.senderFrame.url = rendererUrl;
    event.senderFrame = { url: rendererUrl };
    expect(await monitor()).toEqual(unavailable);
    event.sender = { mainFrame: event.senderFrame, send: vi.fn() };
    expect(await monitor()).toEqual(unavailable);
    expect(readFile).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires the active profile's owner, API server and token", async () => {
    const { monitor, profile } = await setup();
    for (const owner of ["", task.agentId]) {
      profile.userId = owner;
      expect(await monitor()).toEqual(unavailable);
    }
    profile.userId = userId;
    profile.config.server_url = "https://foreign.test";
    expect(await monitor()).toEqual(unavailable);
    profile.config.server_url = apiUrl;
    profile.config.token = "";
    expect(await monitor()).toEqual(unavailable);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops stale requests during a workspace or account switch", async () => {
    const { monitor, session, profile } = await setup();
    fetchMock.mockImplementationOnce(async () => {
      session.workspaceId = task.id;
      return Response.json(health);
    });
    expect(await monitor()).toEqual(unavailable);
    expect(fetchMock).toHaveBeenCalledOnce();
    session.workspaceId = workspaceId;
    for (const key of [session, profile]) {
      fetchMock.mockResolvedValueOnce(Response.json(health)).mockImplementationOnce(async () => {
        key.userId = task.id;
        return Response.json(ok);
      });
      expect(await monitor()).toEqual(unavailable);
      key.userId = userId;
    }
  });

  it("does not sign a request after the profile owner changes during the health probe", async () => {
    const { monitor, profile } = await setup();
    fetchMock.mockImplementationOnce(async () => {
      profile.userId = task.id;
      return Response.json(health);
    });
    expect(await monitor()).toEqual(unavailable);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not post to an unverified health endpoint", async () => {
    const { monitor } = await setup();
    for (const invalid of [{ ...health, profile: undefined }, { ...health, server_url: "https://foreign.test" }]) {
      fetchMock.mockImplementation(async () => Response.json(invalid));
      expect(await monitor()).toEqual(unavailable);
    }
    expect(fetchMock.mock.calls.every(([url]) => String(url).endsWith("/health"))).toBe(true);
  });

  it("degrades safely for an offline daemon, timeout, old CLI or HTTP error", async () => {
    const { monitor } = await setup();
    fetchMock.mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error());
    expect(await monitor()).toEqual({ status: "offline" });
    fetchMock.mockResolvedValueOnce(Response.json(health)).mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
    expect(await monitor()).toEqual({ status: "offline" });
    for (const status of [404, 401, 307, 500]) {
      fetchMock.mockResolvedValueOnce(Response.json(health)).mockResolvedValueOnce(new Response(token, { status }));
      expect(await monitor()).toEqual({ status: status === 404 ? "unsupported" : "unavailable" });
    }
  });

  it("rejects malformed data and extra content without passing it to the renderer", async () => {
    const { monitor } = await setup();
    for (const payload of [
      "invalid JSON", { ...ok, token }, { status: "ok", tasks: null },
      ...[{ stage: "unknown" }, { alerts: ["raw"] }, { toolMs: -1 }, { tool: "exec\nsecret" }, { prompt: token }]
        .map((change) => ({ ...ok, tasks: [{ ...task, ...change }] })),
    ]) {
      fetchMock.mockResolvedValueOnce(Response.json(health))
        .mockResolvedValueOnce(typeof payload === "string" ? new Response(payload) : Response.json(payload));
      expect(await monitor()).toEqual(unavailable);
    }
  });

  it("leaves the installed daemon alone in preview mode", async () => {
    vi.stubEnv("MULTICA_PREVIEW_READ_ONLY", "1");
    const { monitor } = await setup();
    expect(await monitor()).toEqual(unavailable);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
  });
});
