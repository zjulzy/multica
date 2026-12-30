package daemon

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"hash/maphash"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/multica-ai/multica/server/pkg/agent"
	"github.com/multica-ai/multica/server/pkg/awakeclock"
)

// A task lives here only while handleTask owns it. Never expose the raw task,
// provider messages, inputs or outputs through /health or the desktop snapshot.
type monitorSnapshot struct {
	ID             string   `json:"id"`
	AgentID        string   `json:"agentId"`
	Provider       string   `json:"provider"`
	Model          string   `json:"model"`
	RequestedLevel string   `json:"requestedLevel"`
	ActualLevel    string   `json:"actualLevel"`
	Stage          string   `json:"stage"`
	Tool           string   `json:"tool"`
	ToolMs         *int64   `json:"toolMs"`
	ElapsedMs      int64    `json:"elapsedMs"`
	InactiveMs     int64    `json:"inactiveMs"`
	StartupMs      *int64   `json:"startupMs"`
	FirstOutputMs  *int64   `json:"firstOutputMs"`
	Supplement     string   `json:"supplement"`
	SupplementMs   *int64   `json:"supplementMs"`
	Alerts         []string `json:"alerts"`
}

type monitoredCall struct {
	tool    string
	start   time.Time
	input   uint64
	ignored bool
}

type monitorResult struct {
	tool          string
	input, output uint64
	failed        bool
}

type taskMonitor struct {
	mu                                 sync.Mutex
	workspace                          string
	data                               monitorSnapshot
	started, activity, supplementStart time.Time
	sleepActivity                      func() (time.Duration, time.Duration, bool)
	levelSkipped                       bool
	calls                              map[string]monitoredCall
	seed                               maphash.Seed
	previous                           monitorResult
	streak                             [3]time.Time
}

func (d *Daemon) attachMonitor(task Task, provider string, rec *taskPhaseRecorder) func() {
	m := &taskMonitor{
		workspace: task.WorkspaceID,
		started:   rec.started,
		activity:  rec.started,
		seed:      maphash.MakeSeed(),
		calls:     make(map[string]monitoredCall),
		data: monitorSnapshot{
			ID: task.ID, AgentID: task.AgentID, Provider: monitorLabel(provider),
			Stage: "preparing", Supplement: "none",
		},
	}
	if task.Agent != nil {
		m.data.Model = monitorLabel(task.Agent.Model)
		m.data.RequestedLevel = monitorLabel(task.Agent.ThinkingLevel)
	}
	rec.monitor = m
	d.monitoredTasks.Store(task.ID, m)
	return func() { d.monitoredTasks.CompareAndDelete(task.ID, m) }
}

var monitorIdentifier = regexp.MustCompile(`^[\p{L}\p{N}_.:+/@\[\]-]+$`)

func monitorLabel(s string) string {
	if len(s) > 256 || !monitorIdentifier.MatchString(s) {
		return ""
	}
	return s
}

// Some adapters put the command title in Tool. Only providers with
// dedicated tool identifiers may expose a name to the desktop.
func monitorTool(provider, tool string) string {
	if (provider == "codex" || provider == "claude") && monitorLabel(tool) != "" {
		return tool
	}
	return "tool"
}

func monitorFromContext(ctx context.Context) *taskMonitor {
	if r := taskPhaseRecorderFromContext(ctx); r != nil {
		return r.monitor
	}
	return nil
}

func monitorMillis(d time.Duration) *int64 {
	n := max(int64(0), d.Milliseconds())
	return &n
}

func (m *taskMonitor) phase(sample taskPhaseSample, now time.Time) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.activity = now
	switch sample.Phase {
	case taskPhaseRuntimeStarted:
		m.data.Stage = "running"
		m.data.StartupMs = monitorMillis(sample.TotalElapsed)
	case taskPhaseFirstOutputReceived:
		m.data.FirstOutputMs = monitorMillis(sample.TotalElapsed)
	case taskPhaseTurnCompleted, taskPhaseFinished:
		m.data.Stage = "finishing"
		clear(m.calls)
		m.streak = [3]time.Time{}
	}
}

func (m *taskMonitor) wait(waiting bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.activity = time.Now()
	if waiting {
		m.data.Stage = "waiting"
	} else {
		m.data.Stage = "preparing"
	}
}

// Do not pass a level to thread/start until the effective default model is
// known. Only the built-in Codex backend can verify it on that same thread.
func deferCodexLevel(provider, model, level string, builtin bool) bool {
	return builtin && provider == "codex" && model == "" && level != "" && agent.IsKnownThinkingValue(provider, level)
}

func applyMonitorSelection(ctx context.Context, opts *agent.ExecOptions, provider string, builtin bool, requested string, sel taskModelSelection) {
	m := monitorFromContext(ctx)
	if deferCodexLevel(provider, sel.Model, requested, builtin) {
		opts.PendingCodexLevel = requested
	}
	m.configure(sel.Model, requested, opts.PendingCodexLevel == "" && sel.ThinkingLevelWarning != "")
	if provider == "codex" && m != nil {
		opts.OnCodexLevel = m.codexLevel
		opts.OnCodexActivity = m.codexActivity
	}
}

func (m *taskMonitor) codexActivity(waitID string, waiting bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.activity = time.Now()
	if waitID == "" {
		return
	}
	if waiting {
		m.streak = [3]time.Time{}
		if len(m.calls) < 128 {
			m.calls[waitID] = monitoredCall{tool: "wait_agent", start: m.activity, ignored: true}
		}
	} else {
		delete(m.calls, waitID)
	}
}

func (m *taskMonitor) configure(model, level string, skipped bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data.Model, m.data.RequestedLevel, m.levelSkipped = monitorLabel(model), monitorLabel(level), skipped
}

func (m *taskMonitor) codexLevel(model, actual string, applied bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if model != "" {
		m.data.Model = monitorLabel(model)
	}
	m.data.ActualLevel = monitorLabel(actual)
	m.levelSkipped = m.data.RequestedLevel != "" && !applied && m.data.ActualLevel != m.data.RequestedLevel
}

func (m *taskMonitor) delivery(status string, now time.Time) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data.Supplement = status
	if status == "pending" {
		m.supplementStart = now
		m.data.SupplementMs = nil
	} else {
		m.data.SupplementMs = monitorMillis(now.Sub(m.supplementStart))
		if status == "delivered" {
			m.streak = [3]time.Time{}
		}
	}
}

// Bound the work before serializing. Only ordinary JSON-like values are
// eligible; an unknown type may have an arbitrarily expensive MarshalJSON.
func monitorInputFits(input any, budget int) bool {
	var visit func(any, int) bool
	visit = func(value any, depth int) bool {
		budget -= 32
		if budget < 0 || depth > 12 {
			return false
		}
		switch v := value.(type) {
		case map[string]any:
			for key, item := range v {
				budget -= len(key)
				if !visit(item, depth+1) {
					return false
				}
			}
		case []any:
			for _, item := range v {
				if !visit(item, depth+1) {
					return false
				}
			}
		case string:
			budget -= len(v)
		case nil, bool, float64, int, int64:
		default:
			return false
		}
		return budget >= 0
	}
	return visit(input, 0)
}

// Skip explicit polling/wait tools. Only short-lived keyed fingerprints
// participate in comparison. Large tool results are never copied or hashed.
func (m *taskMonitor) call(msg agent.Message, now time.Time) monitoredCall {
	c := monitoredCall{tool: monitorTool(m.data.Provider, msg.Tool), start: now}
	if c.tool == "tool" || !monitorInputFits(msg.Input, 64<<10) {
		c.ignored = true
		return c
	}
	name := strings.ToLower(msg.Tool)
	if strings.Contains(name, "wait") || strings.Contains(name, "poll") || name == "write_stdin" || name == "taskoutput" || name == "sleep" {
		c.ignored = true
		return c
	}
	for _, key := range []string{"command", "cmd"} {
		if command, ok := msg.Input[key].(string); ok {
			cmd := strings.ToLower(strings.TrimSpace(command))
			if strings.Contains(cmd, "sleep ") || strings.Contains(cmd, "wait-process") || strings.HasPrefix(cmd, "timeout ") {
				c.ignored = true
				return c
			}
		}
	}
	input, err := json.Marshal(msg.Input)
	if err != nil || len(input) > 256<<10 {
		c.ignored = true
		return c
	}
	c.input = maphash.Bytes(m.seed, input)
	return c
}

func (m *taskMonitor) observe(msg agent.Message, now time.Time) {
	if m == nil {
		return
	}
	// Provider and seed are immutable after registration. Do not block the
	// desktop sampler or the Codex stream reader while encoding inputs.
	var call monitoredCall
	if msg.Type == agent.MessageToolUse {
		call = m.call(msg, now)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if now.After(m.activity) {
		m.activity = now
	}
	switch msg.Type {
	case agent.MessageText:
		if msg.Content != "" {
			m.streak = [3]time.Time{}
		}
	case agent.MessageToolUse:
		if len(m.calls) < 128 {
			if call.ignored || call.tool != m.previous.tool || (!m.previous.failed && call.input != m.previous.input) {
				m.streak = [3]time.Time{}
			}
			m.calls[msg.CallID] = call
		}
	case agent.MessageToolResult:
		call, ok := m.calls[msg.CallID]
		delete(m.calls, msg.CallID)
		if !ok || call.ignored || len(msg.Output) > 256<<10 {
			m.streak = [3]time.Time{}
			return
		}
		result := monitorResult{tool: call.tool, failed: msg.Status == "failed" || msg.Status == "error"}
		if !result.failed && msg.SummaryOnly {
			m.streak = [3]time.Time{}
			return
		}
		if !result.failed {
			result.input = call.input
			result.output = maphash.String(m.seed, msg.Output)
		}
		if m.previous != result {
			m.streak = [3]time.Time{}
		}
		m.previous = result
		m.streak = [3]time.Time{m.streak[1], m.streak[2], now}
	}
}

func (m *taskMonitor) setSleepActivity(activity func() (time.Duration, time.Duration, bool)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sleepActivity = activity
}

func (m *taskMonitor) snapshot(now time.Time, alerts bool) monitorSnapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	row := m.data
	row.Alerts = []string{}
	row.ElapsedMs = max(int64(0), now.Sub(m.started).Milliseconds())
	inactive := now.Sub(m.activity)
	if m.sleepActivity != nil {
		awake := awakeclock.Now()
		_, last := effectiveSleepActivity(awake, m.sleepActivity)
		// Clamp before subtracting: no sleep is represented by MinInt64.
		inactive = awake - max(awake-inactive, last)
	}
	row.InactiveMs = max(int64(0), inactive.Milliseconds())
	var oldest time.Time
	for _, call := range m.calls {
		if oldest.IsZero() || call.start.Before(oldest) {
			oldest = call.start
			row.Tool = call.tool
			row.ToolMs = monitorMillis(now.Sub(oldest))
		}
	}
	if alerts {
		if row.Stage == "running" && len(m.calls) == 0 && inactive >= 5*time.Minute {
			row.Alerts = append(row.Alerts, "idle")
		}
		if !m.streak[0].IsZero() {
			if m.previous.failed {
				row.Alerts = append(row.Alerts, "failure")
			} else if now.Sub(m.streak[0]) <= 2*time.Minute {
				row.Alerts = append(row.Alerts, "repeat")
			}
		}
		if m.levelSkipped {
			row.Alerts = append(row.Alerts, "level")
		}
	}
	return row
}

// Authenticate a narrowly scoped, short-lived query, without sending the
// daemon's profile credential over the loopback connection.
func (d *Daemon) monitorHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		sig, err := hex.DecodeString(r.Header.Get("X-Multica-Monitor"))
		if err != nil || len(sig) != sha256.Size || d.client == nil || d.client.Token() == "" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		mac := hmac.New(sha256.New, []byte(d.client.Token()))
		mac.Write([]byte("multica-monitor-v1\n"))
		mac.Write(body)
		if !hmac.Equal(sig, mac.Sum(nil)) {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		var q struct {
			WorkspaceID string   `json:"workspaceId"`
			TaskIDs     []string `json:"taskIds"`
			Alerts      bool     `json:"alerts"`
			At          int64    `json:"at"`
		}
		if json.Unmarshal(body, &q) != nil || q.WorkspaceID == "" || len(q.TaskIDs) > 512 {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		now := time.Now()
		if delta := now.Sub(time.UnixMilli(q.At)); delta < -30*time.Second || delta > 30*time.Second {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		rows := make([]monitorSnapshot, 0)
		seen := make(map[string]bool, len(q.TaskIDs))
		for _, id := range q.TaskIDs {
			if seen[id] {
				continue
			}
			seen[id] = true
			v, ok := d.monitoredTasks.Load(id)
			if !ok {
				continue
			}
			m := v.(*taskMonitor)
			if m.workspace == q.WorkspaceID {
				rows = append(rows, m.snapshot(now, q.Alerts))
			}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"status": "ok", "tasks": rows})
	}
}
