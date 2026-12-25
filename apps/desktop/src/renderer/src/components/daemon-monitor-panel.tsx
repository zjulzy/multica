import { useState } from "react";
import { useAuthStore } from "@multica/core/auth";
import { useCurrentWorkspace } from "@multica/core/paths";
import { Button } from "@multica/ui/components/ui/button";
import { Switch } from "@multica/ui/components/ui/switch";
import { useLocale } from "@multica/views/i18n";
import { useDesktopPrefsStore } from "@/stores/desktop-prefs-store";
import { useDaemonMonitor, type LocalTask } from "./use-daemon-monitor";

const zh = {
  local: "本机任务", online: "在线", offline: "守护进程离线", unsupported: "当前守护进程版本不支持监控",
  unavailable: "监控暂不可用", access: "无法读取当前工作区的任务", loading: "正在加载...",
  waiting: "等待资源", running: "运行中", alerts: "提醒", off: "已关闭", toggle: "异常提醒",
  all: "全部", only: "仅看提醒", empty: "暂无本机任务", clear: "暂无提醒",
  agent: "智能体", activity: "当前活动", last: "最近活动", model: "模型", requested: "配置等级",
  actual: "实际等级", unspecified: "未指定", unconfirmed: "未确认", pending: "待启动", defaultModel: "随 CLI 默认",
  startup: "启动耗时", output: "首个输出", supplement: "最近插话", tool: "工具耗时", elapsed: "任务耗时",
  stages: { preparing: "准备中", waiting: "等待资源", running: "运行中", finishing: "收尾中" },
  delivery: { none: "—", pending: "投递中", delivered: "已交付", failed: "投递失败" },
  flags: { idle: "长时间无活动", repeat: "疑似重复", failure: "连续失败", level: "配置提醒" },
  notes: {
    idle: "已超过 5 分钟没有新活动。", repeat: "2 分钟内连续 3 次调用相同，结果一致。",
    failure: "同一工具连续 3 次调用失败。", level: "未应用配置的推理等级。",
  },
};
const en: typeof zh = {
  local: "Local tasks", online: "Online", offline: "Daemon offline", unsupported: "This daemon version does not support monitoring",
  unavailable: "Monitoring unavailable", access: "Cannot load tasks in this workspace", loading: "Loading...",
  waiting: "Waiting", running: "Running", alerts: "Alerts", off: "Off", toggle: "Alerts",
  all: "All", only: "Alerts only", empty: "No local tasks", clear: "No alerts",
  agent: "Agent", activity: "Current activity", last: "Last active", model: "Model", requested: "Configured effort",
  actual: "Actual effort", unspecified: "Unspecified", unconfirmed: "Unconfirmed", pending: "Not started", defaultModel: "CLI default",
  startup: "Startup", output: "First output", supplement: "Last follow-up", tool: "Tool duration", elapsed: "Elapsed",
  stages: { preparing: "Preparing", waiting: "Waiting for resources", running: "Running", finishing: "Finishing" },
  delivery: { none: "—", pending: "Sending", delivered: "Delivered", failed: "Delivery failed" },
  flags: { idle: "Inactive", repeat: "Possible repetition", failure: "Repeated failures", level: "Effort warning" },
  notes: {
    idle: "No activity for 5 minutes.", repeat: "Three identical calls returned the same result within 2 minutes.",
    failure: "The same tool failed three times in a row.", level: "The configured reasoning effort was not applied.",
  },
};

function duration(ms: number | null, s: typeof zh) {
  if (ms === null) return "—";
  if (ms > 0 && ms < 100) return s === zh ? `${ms} 毫秒` : `${ms} ms`;
  if (ms < 60_000) return `${Math.round(ms / 100) / 10}${s === zh ? " 秒" : "s"}`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}${s === zh ? " 分钟" : "m"}`;
  return s === zh ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function DaemonMonitorPanel() {
  const s = useLocale().startsWith("zh") ? zh : en;
  const workspaceId = useCurrentWorkspace()?.id;
  const userId = useAuthStore((state) => state.status === "authenticated" ? state.user?.id : undefined);
  if (!userId || !workspaceId) return <p role="status" className="text-muted-foreground">{s.access}</p>;
  return <Monitor key={`${workspaceId}:${userId}`} workspaceId={workspaceId} userId={userId} s={s} />;
}

function Monitor({ workspaceId, userId, s }: { workspaceId: string; userId: string; s: typeof zh }) {
  const alerts = useDesktopPrefsStore((state) => state.daemonAlertsEnabled);
  const setAlerts = useDesktopPrefsStore((state) => state.setDaemonAlertsEnabled);
  const [only, setOnly] = useState(false);
  const [selection, setSelection] = useState<string>();
  const snapshot = useDaemonMonitor(workspaceId, userId, alerts);
  const tasks = snapshot.status === "ok" ? snapshot.tasks : [];
  const flagged = tasks.filter((row) => row.alerts.length);
  const filtered = alerts && only;
  const visible = filtered ? flagged : tasks;
  const current = visible.find((row) => row.id === selection) ?? visible[0];
  const metrics = [
    [s.local, tasks.length],
    [s.running, tasks.filter((row) => row.stage === "running").length],
    [s.waiting, tasks.filter((row) => row.stage === "waiting").length],
    [s.alerts, alerts ? flagged.length : s.off],
  ] as const;

  return (
    <section className="@container mx-auto flex max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-title font-semibold">{s.local}</h2>
        {snapshot.status === "ok" && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-success/10 px-2 py-1 text-caption font-medium">
            <span className="size-1.5 rounded-full bg-success" />{s.online}
          </span>
        )}
      </div>
      {snapshot.status !== "ok" ? (
        <p role="status" className="rounded-xl border bg-surface p-5 text-muted-foreground">{s[snapshot.status]}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
            {metrics.map(([label, value]) => (
              <div key={label} className="rounded-xl border bg-surface px-4 py-3">
                <dt className="text-caption text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-title-lg font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex rounded-lg bg-muted p-1">
              {[false, true].map((value) => (
                <Button key={String(value)} size="sm" variant="ghost" aria-pressed={filtered === value}
                  disabled={value && !alerts} onClick={() => setOnly(value)}
                  className="aria-pressed:bg-background aria-pressed:shadow-sm aria-pressed:hover:bg-background">
                  {value ? s.only : s.all}
                </Button>
              ))}
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-label">
              {s.toggle}
              <Switch checked={alerts} onCheckedChange={(value) => {
                setOnly(false);
                setAlerts(value);
              }} />
            </label>
          </div>
          {current ? (
            <div className="grid min-w-0 items-start gap-4 @3xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
              <div className="max-h-[55vh] min-w-0 overflow-y-auto rounded-xl border bg-surface">
                <div className={rowLayout + " sticky top-0 z-10 bg-surface py-2 text-caption text-muted-foreground"}>
                  <span>{s.agent}</span><span>{s.activity}</span><span className="text-right">{s.last}</span>
                </div>
                {visible.map((row) => (
                  <button key={row.id} type="button" aria-pressed={current.id === row.id} onClick={() => setSelection(row.id)}
                    className={rowLayout + " border-t py-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-brand/10 aria-pressed:inset-shadow-[3px_0_0_var(--brand)] aria-pressed:hover:bg-brand/15"}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium" title={row.name}>{row.name}</span>
                      <span className="block truncate text-caption text-muted-foreground">{row.provider === "codex" ? "Codex" : row.provider}</span>
                    </span>
                    <span className="min-w-0">
                      {row.alerts.length ? (
                        <span className="inline-flex items-center gap-1.5 rounded-md bg-warning/15 px-2 py-1 text-caption font-medium">
                          <span className="size-1.5 shrink-0 rounded-full bg-warning" />{s.flags[row.alerts[0]!]}
                        </span>
                      ) : s.stages[row.stage]}
                      {row.tool && <span className="block truncate text-caption text-muted-foreground" title={row.tool}>{row.tool}</span>}
                    </span>
                    <span className="text-right text-label tabular-nums">
                      {duration(row.inactiveMs, s)}{s === zh ? "前" : " ago"}
                    </span>
                  </button>
                ))}
              </div>
              <TaskDetails row={current} s={s} />
            </div>
          ) : (
            <p role="status" className="rounded-xl border bg-surface p-5 text-muted-foreground">{filtered ? s.clear : s.empty}</p>
          )}
        </>
      )}
    </section>
  );
}

const rowLayout = "grid w-full grid-cols-[1.1fr_1.5fr_0.85fr] items-center gap-2 px-3 @xl:px-4";

function TaskDetails({ row, s }: { row: LocalTask; s: typeof zh }) {
  const waiting = row.stage === "waiting";
  const details = [
    [s.model, row.model || (waiting ? s.pending : s.defaultModel)],
    [s.requested, row.requestedLevel || s.unspecified],
    [s.actual, row.actualLevel || (waiting ? "—" : s.unconfirmed)],
    [s.elapsed, duration(row.elapsedMs, s)],
    ...(row.tool ? [[s.tool, duration(row.toolMs, s)]] : []),
    [s.startup, duration(row.startupMs, s)],
    [s.output, duration(row.firstOutputMs, s)],
    [s.supplement, [s.delivery[row.supplement], row.supplementMs == null ? null : duration(row.supplementMs, s)].filter(Boolean).join(" · ")],
  ];
  return (
    <aside className="min-w-0 space-y-4 rounded-xl border bg-surface p-4">
      <h3 aria-live="polite" className="font-semibold [overflow-wrap:anywhere]">{row.name}</h3>
      <dl className="space-y-2 text-label">
        {details.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="text-right tabular-nums [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {row.alerts.length > 0 && (
        <div className="space-y-1 rounded-lg bg-warning/15 px-3 py-2 text-label">
          {row.alerts.map((flag) => <p key={flag}>{s.notes[flag]}</p>)}
        </div>
      )}
    </aside>
  );
}
