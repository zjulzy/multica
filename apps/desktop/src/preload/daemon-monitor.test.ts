// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

declare const window: {
  desktopAPI: {
    getDaemonMonitor(request: unknown): Promise<unknown>;
    reportWindowWorkspace(slug: string, workspaceId: string): void;
  };
};

const { invoke, send } = vi.hoisted(() => ({ invoke: vi.fn(), send: vi.fn() }));
vi.mock("electron", () => ({ ipcRenderer: { invoke, send, sendSync: vi.fn() } }));
vi.mock("@electron-toolkit/preload", () => ({ electronAPI: {} }));

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it("reports the active workspace UUID along with the slug", async () => {
  vi.stubGlobal("window", {});
  await import("./index");

  window.desktopAPI.reportWindowWorkspace("acme", "workspace-id");
  expect(send).toHaveBeenCalledWith("window:report-workspace", "acme", "workspace-id");
});

it("routes the monitor snapshot through the dedicated desktop API", async () => {
  vi.stubGlobal("window", {});
  const request = { userId: "user", workspaceId: "workspace", taskIds: [], alerts: false };
  const snapshot = { status: "offline" };
  invoke.mockResolvedValue(snapshot);
  await import("./index");

  expect(await window.desktopAPI.getDaemonMonitor(request)).toEqual(snapshot);
  expect(invoke).toHaveBeenCalledWith("daemon:get-monitor", request);
});
