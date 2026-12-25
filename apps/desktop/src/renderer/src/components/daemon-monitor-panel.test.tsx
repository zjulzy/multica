import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, setApiInstance, setSchemaLogger } from "@multica/core/api";
import { useDesktopPrefsStore } from "@/stores/desktop-prefs-store";
import type { MonitorTask } from "../../../shared/daemon-monitor";
import { DaemonMonitorPanel } from "./daemon-monitor-panel";

const state = vi.hoisted(() => ({ workspace: "ws", user: "me", locale: "zh-Hans", authenticated: true }));
vi.mock("@multica/core/paths", () => ({ useCurrentWorkspace: () => ({ id: state.workspace }) }));
vi.mock("@multica/core/auth", () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({
    user: { id: state.user }, status: state.authenticated ? "authenticated" : "recovering",
  }),
}));
vi.mock("@multica/views/i18n", () => ({ useLocale: () => state.locale }));

const task: MonitorTask = {
  id: "run", agentId: "a", provider: "codex", model: "model-one",
  requestedLevel: "high", actualLevel: "", stage: "running",
  tool: "exec_command", toolMs: 4200, elapsedMs: 15000, inactiveMs: 8000,
  startupMs: 2000, firstOutputMs: 3600, supplement: "delivered", supplementMs: 600,
  alerts: ["repeat", "level"],
};
const waiting: MonitorTask = {
  ...task, id: "wait", agentId: "b", model: "", requestedLevel: "", stage: "waiting",
  tool: "", toolMs: null, startupMs: null, firstOutputMs: null, supplement: "none",
  supplementMs: null, alerts: [],
};
const warn = vi.fn();
const monitor = vi.fn();
const network = vi.fn();
let client: QueryClient;
const panel = () => <QueryClientProvider client={client}><DaemonMonitorPanel /></QueryClientProvider>;

beforeEach(() => {
  Object.assign(state, { workspace: "ws", user: "me", locale: "zh-Hans", authenticated: true });
  useDesktopPrefsStore.setState({ daemonAlertsEnabled: true });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  warn.mockClear();
  setSchemaLogger({ warn, debug: vi.fn(), info: vi.fn(), error: vi.fn() });
  setApiInstance(new ApiClient("https://example.test"));
  network.mockReset().mockImplementation(async (url: string) => {
    const visible = { id: "run", workspace_id: "ws", agent_id: "a", status: "running" };
    if (url.includes("/api/agent-task-snapshot")) return Response.json([
      visible, { ...visible, id: "wait", agent_id: "b", status: "waiting_local_directory" },
      { ...visible, id: "hidden", restricted: true }, { ...visible, id: "done", status: "completed" },
      { ...visible, id: "private", agent_id: "not-listed" }, { ...visible, id: "outside", workspace_id: "other" },
      { ...visible, id: "foreign-agent", agent_id: "c" },
    ]);
    if (url.includes("/api/agents?")) return Response.json([
      { id: "a", name: "Alpha", workspace_id: "ws" },
      { id: "b", name: "Beta", workspace_id: "ws" },
      { id: "c", name: "Gamma", workspace_id: "other" },
    ]);
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", network);
  monitor.mockReset().mockResolvedValue({ status: "ok", tasks: [task, waiting] });
  Object.defineProperty(window, "desktopAPI", { configurable: true, value: { getDaemonMonitor: monitor } });
});
afterEach(() => {
  client.clear();
  vi.unstubAllGlobals();
});

describe("DaemonMonitorPanel", () => {
  it("uses only allowed server task/agent pairs and never echoes mismatched local rows", async () => {
    monitor.mockResolvedValue({ status: "ok", tasks: [
      task, { ...waiting, agentId: "a", tool: "wrong-agent" }, { ...task, id: "hidden", tool: "private-tool" },
    ] });
    render(panel());
    expect(screen.getByText("正在加载...")).toBeInTheDocument();
    await screen.findByText("model-one");
    expect(monitor).toHaveBeenCalledWith({ workspaceId: "ws", userId: "me", taskIds: ["run", "wait"], alerts: true });
    expect(screen.queryByText(/private-tool|wrong-agent/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Alpha/ })).toHaveLength(1);
    expect(screen.getByText("未确认")).toBeInTheDocument();
    expect(screen.getByText("4.2 秒")).toBeInTheDocument();
    expect(screen.getByText("已交付 · 0.6 秒")).toBeInTheDocument();
  });

  it("updates selection with the filter and disables both the alert display and collection", async () => {
    render(panel());
    fireEvent.click(await screen.findByRole("button", { name: /Beta/ }));
    expect(screen.getByRole("heading", { name: "Beta" })).toBeInTheDocument();
    expect(screen.getByText("待启动")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "仅看提醒" }));
    expect(screen.queryByText("Beta")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Alpha" })).toBeInTheDocument();
    expect(screen.getByText("疑似重复")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "异常提醒" }));
    expect(useDesktopPrefsStore.getState().daemonAlertsEnabled).toBe(false);
    expect(await screen.findByRole("button", { name: /Beta/ })).toBeInTheDocument();
    expect(screen.queryByText("疑似重复")).not.toBeInTheDocument();
    expect(monitor).toHaveBeenLastCalledWith(expect.objectContaining({ alerts: false }));
    act(() => useDesktopPrefsStore.getState().setDaemonAlertsEnabled(true));
    expect(await screen.findByText("疑似重复")).toBeInTheDocument();
  });

  it("clears previous readings immediately on account or workspace changes", async () => {
    const { rerender } = render(panel());
    await screen.findByText("model-one");
    state.workspace = "other";
    monitor.mockResolvedValue({ status: "ok", tasks: [] });
    rerender(panel());
    expect(screen.queryByText("model-one")).not.toBeInTheDocument();
    await screen.findByText("暂无本机任务");
    expect(monitor).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId: "other", taskIds: [] }));
    state.user = "another";
    network.mockImplementation(async () => new Response("{}", { status: 403 }));
    const calls = monitor.mock.calls.length;
    rerender(panel());
    await screen.findByText("无法读取当前工作区的任务");
    expect(monitor).toHaveBeenCalledTimes(calls);
  });

  it("rejects malformed visibility data without logging private server payloads", async () => {
    network.mockImplementation(async () => Response.json([{ id: "run", result: "private-output" }]));
    render(panel());
    await screen.findByText("无法读取当前工作区的任务");
    expect(monitor).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private-output");
  });

  it("splits large active sets at the IPC limit", async () => {
    network.mockImplementation(async (url: string) => url.includes("/api/agent-task-snapshot")
      ? Response.json(Array.from({ length: 513 }, (_, i) => ({
          id: String(i), workspace_id: "ws", agent_id: "a", status: "running",
        })))
      : Response.json([{ id: "a", name: "Alpha", workspace_id: "ws" }]));
    monitor.mockResolvedValueOnce({ status: "ok", tasks: [] })
      .mockResolvedValueOnce({ status: "ok", tasks: [{ ...task, id: "512" }] });
    render(panel());
    await screen.findByText("model-one");
    expect(monitor.mock.calls[0]![0].taskIds).toHaveLength(512);
    expect(monitor.mock.calls[1]![0].taskIds).toEqual(["512"]);
  });

  it("does not request samples during account recovery", async () => {
    state.authenticated = false;
    render(panel());
    expect(network).not.toHaveBeenCalled();
    expect(monitor).not.toHaveBeenCalled();
  });

  it("removes rows when access is revoked during polling", async () => {
    render(panel());
    await screen.findByText("model-one");
    network.mockImplementation(async () => new Response("{}", { status: 403 }));
    await act(async () => { await client.refetchQueries({ queryKey: ["workspaces", "ws"] }); });
    await waitFor(() => expect(screen.queryByText("model-one")).not.toBeInTheDocument());
    expect(screen.getByText("无法读取当前工作区的任务")).toBeInTheDocument();
  });

  it.each([
    ["offline", "Daemon offline"], ["unsupported", "This daemon version does not support monitoring"],
    ["unavailable", "Monitoring unavailable"],
  ])("shows the %s state without stale task data", async (status, message) => {
    state.locale = "en";
    monitor.mockResolvedValue({ status });
    render(panel());
    await screen.findByText(message);
    expect(screen.queryByText("model-one")).not.toBeInTheDocument();
  });

  it("distinguishes an empty filter from no local tasks", async () => {
    monitor.mockResolvedValue({ status: "ok", tasks: [waiting] });
    render(panel());
    fireEvent.click(await screen.findByRole("button", { name: "仅看提醒" }));
    expect(screen.getByText("暂无提醒")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Beta" })).not.toBeInTheDocument();
  });
});
