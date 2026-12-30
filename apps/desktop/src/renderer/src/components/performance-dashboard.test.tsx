import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PerformanceDashboard } from "./performance-dashboard";

const data = vi.hoisted(() => ({ desktop: vi.fn(), liwork: vi.fn(), monitor: vi.fn() }));
vi.mock("@multica/core/auth", () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({ status: "authenticated", user: { id: "user" } }),
}));
vi.mock("@multica/core/paths", () => ({
  issueRouteRef: ({ id, identifier }: { id: string; identifier: string }) => identifier || id, useCurrentWorkspace: () => ({ id: "ws", slug: "team" }), useWorkspacePaths: () => ({ agentDetail: (id: string) => `/team/agents/${id}` }), paths: { workspace: (slug: string) => ({ issueDetail: (id: string) => `/${slug}/issues/${id}` }) } }));
vi.mock("@multica/core/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@multica/core/api")>(),
  api: {
    listAgents: async () => [{ id: "agent", workspace_id: "ws", name: "Agent A" }],
    getAgentTaskSnapshot: async () => [{ id: "task", workspace_id: "ws", agent_id: "agent", status: "running", issue_id: "issue" }],
  },
}));
vi.mock("@multica/core/workspace", () => ({ workspaceListOptions: () => ({ queryKey: ["workspaces"], queryFn: async () => [] }) }));
vi.mock("@multica/views/i18n", () => ({ useLocale: () => "zh-Hans" }));
vi.mock("@multica/views/layout", () => ({ PageHeader: ({ children }: any) => <header>{children}</header> }));
vi.mock("@multica/views/navigation", () => ({ AppLink: ({ href, children }: any) => <a href={href}>{children}</a> }));
beforeEach(() => {
  data.desktop.mockReset().mockResolvedValue({ totalCpu: 3, totalMemory: 104857600, sampledAt: Date.now(), processes: [{ pid: 42, kind: "window", cpu: 3, memory: 104857600 }] });
  data.liwork.mockReset().mockResolvedValue({ sessions: [], terminalsAvailable: true, metricsAvailable: true, sampledAt: Date.now() });
  data.monitor.mockReset().mockResolvedValue({ status: "ok", tasks: [] });
  Object.defineProperty(window, "desktopAPI", { configurable: true, value: { getDesktopPerformanceSnapshot: data.desktop, getLiworkSnapshot: data.liwork, getDaemonMonitor: data.monitor } });
});
describe("performance dashboard", () => {
  it("only samples the active performance tab", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><PerformanceDashboard /></QueryClientProvider>);
    await screen.findByText("Agent A");
    expect(data.monitor).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "守护进程" }));
    await screen.findByText("暂无本机任务");
    const samples = data.desktop.mock.calls.length;
    await act(async () => { await client.refetchQueries({ type: "active" }); });
    expect(data.desktop).toHaveBeenCalledTimes(samples);

    fireEvent.click(screen.getByRole("tab", { name: "性能总览" }));
    await screen.findByText("Agent A");
    const requests = data.monitor.mock.calls.length;
    expect(requests).toBeGreaterThan(0);
    await act(async () => { await client.refetchQueries({ type: "active" }); });
    expect(data.monitor).toHaveBeenCalledTimes(requests);
    view.unmount();
    client.clear();
  });

  it("shows live client usage and active agents without inventing agent resource data", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><PerformanceDashboard /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByText("Agent A")).toBeInTheDocument());
    expect(screen.getAllByText("100 MB").length).toBeGreaterThan(0);
    expect(screen.getByText(/资源占用不可用/)).toBeInTheDocument();
    expect(data.desktop).toHaveBeenCalled();
    view.unmount(); client.clear();
  });
});
