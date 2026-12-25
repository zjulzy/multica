import { createHmac } from "node:crypto";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import type { MonitorRequest, MonitorSnapshot, MonitorTask } from "../shared/daemon-monitor";
import { probeProfileHealth } from "./daemon-port";
import { deriveProfileName } from "./daemon-profile";
import { isTrustedRendererURL } from "./navigation-guard";

const id = z.guid();
const requestSchema = z.strictObject({
  userId: id,
  workspaceId: id,
  taskIds: z.array(id).max(512),
  alerts: z.boolean(),
}) satisfies z.ZodType<MonitorRequest>;

const ms = z.int().nonnegative();
const label = z.string().max(256).regex(/^[\p{L}\p{N}_.:+/@[\]-]*$/u);
const taskSchema = z.strictObject({
  id,
  agentId: id,
  provider: label,
  model: label,
  requestedLevel: label,
  actualLevel: label,
  stage: z.enum(["preparing", "waiting", "running", "finishing"]),
  tool: label,
  toolMs: ms.nullable(),
  elapsedMs: ms,
  inactiveMs: ms,
  startupMs: ms.nullable(),
  firstOutputMs: ms.nullable(),
  supplement: z.enum(["none", "pending", "delivered", "failed"]),
  supplementMs: ms.nullable(),
  alerts: z.array(z.enum(["idle", "repeat", "failure", "level"])).max(4),
}) satisfies z.ZodType<MonitorTask>;

const snapshotSchema = z.strictObject({
  status: z.literal("ok"),
  tasks: z.array(taskSchema).max(512),
});

export interface MonitorAccess {
  rendererUrl: string;
  apiUrl: string;
  session: (window: BrowserWindow) => { userId: string | null; workspaceId: string | null };
}

interface MonitorDependencies {
  windows: () => readonly BrowserWindow[];
  currentProfile: () => string | null;
  readConfig: (profile: string) => Promise<Record<string, unknown>>;
  readUserId: (profile: string) => Promise<string | null>;
  probe: (port: number) => Promise<{
    status?: string;
    profile?: string;
    pid?: number;
    server_url?: string;
  } | null>;
}

const unavailable = { status: "unavailable" } as const;
const offline = { status: "offline" } as const;

export async function getDaemonMonitor(
  event: IpcMainInvokeEvent,
  input: unknown,
  access: MonitorAccess,
  deps: MonitorDependencies,
): Promise<MonitorSnapshot> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success || !access.apiUrl) return unavailable;
  const { userId, workspaceId, taskIds, alerts } = parsed.data;
  const profile = deriveProfileName(access.apiUrl);
  const frame = event.senderFrame;
  const isCurrent = () => {
    const window = deps.windows().find((win) => !win.isDestroyed() && win.webContents === event.sender);
    if (
      !window || !frame || frame !== event.sender.mainFrame ||
      !isTrustedRendererURL(frame.url, access.rendererUrl) ||
      deps.currentProfile() !== profile
    ) return false;
    const session = access.session(window);
    return session.userId === userId && session.workspaceId === workspaceId;
  };

  try {
    if (!isCurrent()) return unavailable;
    const [owner, config] = await Promise.all([deps.readUserId(profile), deps.readConfig(profile)]);
    if (
      owner !== userId || config.server_url !== access.apiUrl ||
      typeof config.token !== "string" || !config.token.trim() || !isCurrent()
    ) return unavailable;

    const health = await probeProfileHealth(profile, async (port) => {
      const payload = await deps.probe(port);
      return payload ? { ...payload, port } : null;
    });
    if (!health || health.status !== "running") return offline;
    if (health.profile !== profile || health.server_url !== access.apiUrl) return unavailable;
    // A slow health probe or POST can span a profile switch by another window.
    if ((await deps.readUserId(profile)) !== userId || !isCurrent()) return unavailable;

    const body = JSON.stringify({ workspaceId, taskIds, alerts, at: Date.now() });
    const signature = createHmac("sha256", config.token)
      .update("multica-monitor-v1\n")
      .update(body)
      .digest("hex");
    const response = await fetch(`http://127.0.0.1:${health.port}/desktop/task-monitor`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Multica-Monitor": signature },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(2_000),
    });
    if (response.status === 404) return { status: "unsupported" };
    if (!response.ok) return unavailable;
    const snapshot = snapshotSchema.safeParse(await response.json());
    if (!snapshot.success || (await deps.readUserId(profile)) !== userId || !isCurrent()) return unavailable;
    const allowed = new Set(taskIds);
    return { status: "ok", tasks: snapshot.data.tasks.filter((task) => allowed.has(task.id)) };
  } catch (error) {
    return error instanceof SyntaxError ? unavailable : offline;
  }
}
