import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { agentTaskSnapshotKeys } from "@multica/core/agents/queries";
import { api, parseWithFallback } from "@multica/core/api";
import { workspaceKeys } from "@multica/core/workspace/queries";
import type { MonitorRequest, MonitorSnapshot, MonitorTask } from "../../../shared/daemon-monitor";

// Reject the whole list before the shared schema logger can include raw results or instructions.
const agentFields = z.array(z.object({
  id: z.string(), workspace_id: z.string(), name: z.string(),
})).nullable().catch(null);
// The snapshot also carries restricted presence rows. They never authorize a local lookup.
const taskFields = z.array(z.object({
  id: z.string(), agent_id: z.string(), workspace_id: z.string(), status: z.string(),
  restricted: z.boolean().optional(),
})).nullable().catch(null);
const active = new Set(["queued", "dispatched", "running", "waiting_local_directory"]);
const batchLimit = 512;

async function sample(request: MonitorRequest, signal: AbortSignal): Promise<MonitorSnapshot> {
  const tasks: MonitorTask[] = [];
  // An empty allowlist still probes daemon availability and protocol support.
  for (let i = 0; i === 0 || i < request.taskIds.length; i += batchLimit) {
    signal.throwIfAborted();
    const taskIds = request.taskIds.slice(i, i + batchLimit);
    const result = await window.desktopAPI.getDaemonMonitor({ ...request, taskIds });
    if (result.status !== "ok") return result;
    tasks.push(...result.tasks);
  }
  return { status: "ok", tasks };
}

export type LocalTask = MonitorTask & { name: string };
type Reading =
  | { status: "ok"; tasks: LocalTask[] }
  | { status: Exclude<MonitorSnapshot["status"], "ok"> | "loading" | "access" };

export function useDaemonMonitor(workspaceId: string, userId: string, alerts: boolean): Reading {
  // Retain workspace invalidations while avoiding the general presence cache across sign-ins.
  const refresh = { gcTime: 0, retry: false, staleTime: 0, refetchInterval: 30_000, refetchIntervalInBackground: false };
  const agents = useQuery({
    ...refresh,
    queryKey: [...workspaceKeys.agents(workspaceId), "monitor", userId],
    queryFn: async () => parseWithFallback<z.infer<typeof agentFields>>(
      await api.listAgents({ workspace_id: workspaceId, include_archived: true }),
      agentFields, null, { endpoint: "/api/agents" },
    ),
  });
  const tasks = useQuery({
    ...refresh,
    queryKey: [...agentTaskSnapshotKeys.list(workspaceId), "monitor", userId],
    queryFn: async () => parseWithFallback<z.infer<typeof taskFields>>(
      await api.getAgentTaskSnapshot(), taskFields, null, { endpoint: "/api/agent-task-snapshot" },
    ),
  });

  const names = new Map((agents.data ?? []).filter((a) => a.workspace_id === workspaceId).map((a) => [a.id, a.name]));
  const allowed = new Map((tasks.data ?? [])
    .filter((t) => t.workspace_id === workspaceId && !t.restricted && active.has(t.status) && names.has(t.agent_id))
    .map((t) => [t.id, t.agent_id]));
  const request = { workspaceId, userId, alerts, taskIds: [...allowed.keys()] };
  const denied = agents.isError || tasks.isError || agents.isPaused || tasks.isPaused || agents.data === null || tasks.data === null;
  const reading = useQuery({
    ...refresh,
    queryKey: ["daemon-monitor", request],
    enabled: !denied && !!agents.data && !!tasks.data,
    queryFn: ({ signal }) => sample(request, signal),
    refetchInterval: 5_000,
  });
  if (denied) return { status: "access" };
  if (reading.isError || reading.isPaused) return { status: "unavailable" };
  if (!agents.data || !tasks.data || !reading.data) return { status: "loading" };
  if (reading.data.status !== "ok") return reading.data;
  return {
    status: "ok",
    tasks: reading.data.tasks.flatMap((row) => {
      const name = names.get(row.agentId);
      if (name === undefined || allowed.get(row.id) !== row.agentId) return [];
      return [{ ...row, name, alerts: alerts ? row.alerts : [] }];
    }),
  };
}
