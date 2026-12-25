export const DAEMON_MONITOR_CHANNEL = "daemon:get-monitor";

export interface MonitorRequest {
  workspaceId: string;
  userId: string;
  taskIds: string[];
  alerts: boolean;
}

export interface MonitorTask {
  id: string;
  agentId: string;
  provider: string;
  model: string;
  requestedLevel: string;
  actualLevel: string;
  stage: "preparing" | "waiting" | "running" | "finishing";
  tool: string;
  toolMs: number | null;
  elapsedMs: number;
  inactiveMs: number;
  startupMs: number | null;
  firstOutputMs: number | null;
  supplement: "none" | "pending" | "delivered" | "failed";
  supplementMs: number | null;
  alerts: ("idle" | "repeat" | "failure" | "level")[];
}

export type MonitorSnapshot =
  | { status: "ok"; tasks: MonitorTask[] }
  | { status: "offline" | "unsupported" | "unavailable" };
