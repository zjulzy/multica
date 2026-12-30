package daemon

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/multica-ai/multica/server/pkg/agent"
	"github.com/multica-ai/multica/server/pkg/awakeclock"
)

func TestMonitorExplicitSleep(t *testing.T) {
	for _, wake := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			d := new(Daemon)
			rec := newTaskPhaseRecorder(nil, time.Now)
			defer d.attachMonitor(Task{ID: "sleep"}, "codex", rec)()
			ctx := withTaskPhaseRecorder(t.Context(), rec)
			start := awakeclock.Now()
			deadline := start + 10*time.Minute
			end := deadline
			if wake {
				end = start + 6*time.Minute
			}
			messages := make(chan agent.Message)
			results := make(chan agent.Result, 1)
			backend := sessionBackend{session: &agent.Session{
				Messages: messages, Result: results,
				SleepActivity: func() (time.Duration, time.Duration, bool) {
					if wake && awakeclock.Now() >= end {
						return end, deadline, false
					}
					return start, deadline, true
				},
			}}
			go func() {
				if _, _, err := d.executeAndDrain(ctx, backend, "test", agent.ExecOptions{}, slog.Default(), "sleep", "", new(atomic.Int32)); err != nil {
					t.Errorf("drain: %v", err)
				}
			}()
			synctest.Wait()
			check := func(inactive time.Duration, idle bool) {
				t.Helper()
				row := rec.monitor.snapshot(time.Now(), true)
				if row.Stage != "running" || row.InactiveMs != inactive.Milliseconds() || slices.Contains(row.Alerts, "idle") != idle {
					t.Errorf("wake=%v want inactive=%s idle=%v, got %+v", wake, inactive, idle, row)
				}
			}
			time.Sleep(5 * time.Minute)
			check(0, false)
			time.Sleep(end - awakeclock.Now() + 4*time.Minute)
			check(4*time.Minute, false)
			time.Sleep(time.Minute)
			check(5*time.Minute, true)
			close(messages)
			results <- agent.Result{Status: "completed"}
			synctest.Wait()
			if rec.monitor.sleepActivity != nil {
				t.Error("completed session still affects the task monitor")
			}
		})
	}
}

func TestMonitorDrainAndCodexSelection(t *testing.T) {
	d, _ := newTranscriptRecorder(t)
	r := newTaskPhaseRecorder(nil, time.Now)
	ctx := withTaskPhaseRecorder(t.Context(), r)
	defer d.attachMonitor(Task{ID: "one"}, "codex", r)()
	opts := agent.ExecOptions{}
	applyMonitorSelection(ctx, &opts, "codex", true, "low", taskModelSelection{ThinkingLevelWarning: "no explicit model"})
	if opts.PendingCodexLevel != "low" || opts.ThinkingLevel != "" || opts.OnCodexLevel == nil {
		t.Fatal("default model not deferred")
	}
	opts.OnCodexLevel("codex-model", "medium", false)
	msgs := make(chan agent.Message, 6)
	for _, id := range []string{"1", "2", "3"} {
		msgs <- agent.Message{Type: agent.MessageToolUse, CallID: id, Tool: "read"}
		msgs <- agent.Message{Type: agent.MessageToolResult, CallID: id, Status: "failed"}
	}
	close(msgs)
	results := make(chan agent.Result, 1)
	results <- agent.Result{Status: "completed"}
	close(results)
	backend := sessionBackend{session: &agent.Session{Messages: msgs, Result: results}}
	if _, _, err := d.executeAndDrain(ctx, backend, "test", opts, slog.Default(), "one", "", new(atomic.Int32)); err != nil {
		t.Fatal(err)
	}
	got := r.monitor.snapshot(time.Now(), true)
	if !slices.Contains(got.Alerts, "failure") || !slices.Contains(got.Alerts, "level") || got.FirstOutputMs == nil || got.Model != "codex-model" {
		t.Fatalf("%+v", got)
	}
	for _, tc := range []struct {
		provider, model string
		builtin         bool
	}{{"claude", "", true}, {"codex", "explicit", true}, {"codex", "", false}} {
		other := agent.ExecOptions{Model: tc.model}
		applyMonitorSelection(ctx, &other, tc.provider, tc.builtin, "low", taskModelSelection{Model: tc.model})
		if other.PendingCodexLevel != "" {
			t.Fatal(tc)
		}
	}
}

func TestMonitorNeverExposesCommandTitles(t *testing.T) {
	for _, tc := range []struct{ provider, tool, want string }{
		{"hermes", "git-private-alias", "tool"},
		{"opencode", "sleep 1", "tool"},
		{"codex", "read_file", "read_file"},
		{"claude", "Bash", "Bash"},
		{"codex", "echo private", "tool"},
	} {
		d := new(Daemon)
		rec := newTaskPhaseRecorder(nil, time.Now)
		defer d.attachMonitor(Task{ID: "a"}, tc.provider, rec)()
		rec.monitor.configure("model with private suffix", "low", false)
		rec.monitor.observe(agent.Message{Type: agent.MessageToolUse, Tool: tc.tool}, time.Now())
		got := rec.monitor.snapshot(time.Now(), true)
		if got.Tool != tc.want || got.Model != "" {
			t.Errorf("%s got %q model %q", tc.provider, got.Tool, got.Model)
		}
	}
}

func TestMonitorSnapshotScopeAndLifecycle(t *testing.T) {
	d := &Daemon{client: NewClient("http://localhost")}
	d.client.SetToken("local-fake")
	handler := d.monitorHandler()
	start := time.Now()
	task := Task{ID: "one", AgentID: "a", WorkspaceID: "ws"}
	rec := newTaskPhaseRecorder(nil, func() time.Time { return start })
	end := d.attachMonitor(task, "codex", rec)
	defer d.attachMonitor(Task{ID: "hidden", WorkspaceID: "ws"}, "codex", newTaskPhaseRecorder(nil, time.Now))()
	defer d.attachMonitor(Task{ID: "other", WorkspaceID: "other"}, "codex", newTaskPhaseRecorder(nil, time.Now))()
	m := monitorFromContext(withTaskPhaseRecorder(context.Background(), rec))
	rec.Mark(taskPhaseRuntimeStarted)
	m.observe(agent.Message{Type: agent.MessageToolUse, CallID: "x", Tool: "read", Input: map[string]any{"cmd": "secret-payload"}}, start)
	m.observe(agent.Message{Type: agent.MessageToolResult, CallID: "x", Output: "secret-response"}, start)
	req := func(at time.Time, valid bool) *httptest.ResponseRecorder {
		payload, _ := json.Marshal(map[string]any{"workspaceId": "ws", "at": at.UnixMilli(), "alerts": true, "taskIds": []string{"one", "other", "one"}})
		r := httptest.NewRequest("POST", "/desktop/task-monitor", strings.NewReader(string(payload)))
		mac := hmac.New(sha256.New, []byte("local-fake"))
		mac.Write([]byte("multica-monitor-v1\n"))
		mac.Write(payload)
		if valid {
			r.Header.Set("X-Multica-Monitor", hex.EncodeToString(mac.Sum(nil)))
		}
		w := httptest.NewRecorder()
		handler(w, r)
		return w
	}
	for _, r := range []*httptest.ResponseRecorder{req(start, false), req(start.Add(-time.Hour), true), req(start.Add(time.Hour), true)} {
		if r.Code != http.StatusForbidden {
			t.Fatalf("unauthorized %v", r.Code)
		}
	}
	w := req(start, true)
	var data struct {
		Status string
		Tasks  []monitorSnapshot
	}
	if w.Code != 200 || strings.Contains(w.Body.String(), "secret") || json.Unmarshal(w.Body.Bytes(), &data) != nil || data.Status != "ok" || len(data.Tasks) != 1 || data.Tasks[0].ID != "one" || data.Tasks[0].Stage != "running" || data.Tasks[0].StartupMs == nil {
		t.Fatal(w.Body.String())
	}
	end()
	if w := req(start, true); !strings.Contains(w.Body.String(), `"tasks":[]`) {
		t.Fatal(w.Body.String())
	}
}

func TestMonitorWarningThresholds(t *testing.T) {
	d := new(Daemon)
	now := time.Now()
	rec := newTaskPhaseRecorder(nil, func() time.Time { return now })
	defer d.attachMonitor(Task{ID: "one"}, "codex", rec)()
	m := rec.monitor
	m.wait(true)
	if got := m.snapshot(now.Add(time.Hour), true); got.Stage != "waiting" || len(got.Alerts) > 0 {
		t.Fatal(got)
	}
	m.wait(false)
	now = now.Add(1250 * time.Millisecond)
	rec.Mark(taskPhaseRuntimeStarted)
	if got := m.snapshot(now.Add(time.Minute*5-time.Millisecond), true); len(got.Alerts) != 0 {
		t.Fatal(got)
	}
	if got := m.snapshot(now.Add(time.Minute*5), true); !slices.Equal(got.Alerts, []string{"idle"}) {
		t.Fatal(got)
	}
	now = now.Add(time.Second)
	rec.Mark(taskPhaseFirstOutputReceived)
	m.observe(agent.Message{Type: agent.MessageToolUse, CallID: "a", Tool: "exec_command"}, now)
	if got := m.snapshot(now.Add(10*time.Minute), true); len(got.Alerts) > 0 || got.Tool != "exec_command" || *got.ToolMs != 600000 || *got.StartupMs != 1250 || *got.FirstOutputMs != 2250 {
		t.Fatal(got)
	}
	m.observe(agent.Message{Type: agent.MessageToolResult, CallID: "a"}, now)
	call := func(cmd, status string) {
		m.observe(agent.Message{Type: agent.MessageToolUse, CallID: "b", Tool: "exec_command", Input: map[string]any{"command": cmd}}, now)
		m.observe(agent.Message{Type: agent.MessageToolResult, CallID: "b", Output: "output", Status: status}, now)
	}
	for range 4 {
		call("sleep 3", "")
	}
	if got := m.snapshot(now, true); len(got.Alerts) > 0 {
		t.Fatal(got)
	}
	call("check", "")
	now = now.Add(121 * time.Second)
	call("check", "")
	call("check", "")
	if got := m.snapshot(now, true); len(got.Alerts) > 0 {
		t.Fatal(got)
	}
	call("check", "")
	if got := m.snapshot(now, true); !slices.Equal(got.Alerts, []string{"repeat"}) {
		t.Fatal(got)
	}
	if got := m.snapshot(now, false); len(got.Alerts) > 0 {
		t.Fatal(got)
	}
	if got := m.snapshot(now.Add(121*time.Second), true); len(got.Alerts) > 0 {
		t.Fatalf("stale repeat: %+v", got)
	}
	m.observe(agent.Message{Type: agent.MessageToolUse, Tool: "exec_command", CallID: "c", Input: map[string]any{"cmd": "sleep 3"}}, now)
	if got := m.snapshot(now, true); len(got.Alerts) > 0 {
		t.Fatalf("wait still flagged: %+v", got)
	}
	m.observe(agent.Message{Type: agent.MessageToolResult, CallID: "c"}, now)
	for range 3 {
		call("build", "failed")
	}
	if got := m.snapshot(now, true); !slices.Equal(got.Alerts, []string{"failure"}) {
		t.Fatal(got)
	}
	m.observe(agent.Message{Type: agent.MessageText, Content: "progress"}, now)
	if got := m.snapshot(now, true); len(got.Alerts) > 0 {
		t.Fatal(got)
	}
}

func TestMonitorDiscardSummariesAndTrackProgress(t *testing.T) {
	d := new(Daemon)
	rec := newTaskPhaseRecorder(nil, time.Now)
	defer d.attachMonitor(Task{ID: "task"}, "codex", rec)()
	m := rec.monitor
	rec.Mark(taskPhaseRuntimeStarted)
	now := time.Now()
	for range 3 {
		m.observe(agent.Message{Type: agent.MessageToolUse, CallID: "x", Tool: "fetch"}, now)
		m.observe(agent.Message{Type: agent.MessageToolResult, CallID: "x", Output: "completed", SummaryOnly: true}, now)
	}
	if got := m.snapshot(now, true); len(got.Alerts) > 0 {
		t.Fatal(got)
	}
	m.mu.Lock()
	m.activity = now.Add(-time.Hour)
	m.mu.Unlock()
	if got := m.snapshot(now, true); !slices.Contains(got.Alerts, "idle") {
		t.Fatalf("expected idle before progress: %+v", got)
	}
	opts := agent.ExecOptions{}
	applyMonitorSelection(withTaskPhaseRecorder(t.Context(), rec), &opts, "codex", true, "", taskModelSelection{})
	opts.OnCodexActivity("", false)
	if got := m.snapshot(time.Now(), true); len(got.Alerts) > 0 {
		t.Fatal(got)
	}
	opts.OnCodexActivity("wait", true)
	if got := m.snapshot(now.Add(time.Hour), true); got.Tool != "wait_agent" || len(got.Alerts) > 0 {
		t.Fatal(got)
	}
	opts.OnCodexActivity("wait", false)
	if got := m.snapshot(now, true); got.Tool != "" {
		t.Fatal(got)
	}
}

func TestMonitorInputBudget(t *testing.T) {
	if !monitorInputFits(map[string]any{"a": []any{"a", true, 7.0, nil}}, 1024) {
		t.Fatal("ordinary JSON rejected")
	}
	cycle := map[string]any{}
	cycle["child"] = cycle
	for _, input := range []map[string]any{cycle, {"x": strings.Repeat("a", 1<<20)}, {"nested": []any{strings.Repeat("x", 600), strings.Repeat("y", 600)}}} {
		if monitorInputFits(input, 1024) {
			t.Fatal("unbounded input")
		}
	}
}

func TestMonitorLevelAndDelivery(t *testing.T) {
	d := new(Daemon)
	now := time.Now()
	rec := newTaskPhaseRecorder(nil, func() time.Time { return now })
	defer d.attachMonitor(Task{ID: "task"}, "codex", rec)()
	m := rec.monitor
	m.configure("", "low", false)
	m.codexLevel("model", "low", false)
	if got := m.snapshot(now, true); len(got.Alerts) != 0 {
		t.Fatal("runtime default already matches", got)
	}
	m.codexLevel("model", "medium", false)
	if got := m.snapshot(now, true); !slices.Contains(got.Alerts, "level") || got.ActualLevel != "medium" {
		t.Fatal(got)
	}
	m.codexLevel("model", "", true)
	m.delivery("pending", now)
	if got := m.snapshot(now, true); len(got.Alerts) != 0 || got.ActualLevel != "" || got.Supplement != "pending" {
		t.Fatal(got)
	}
	m.delivery("delivered", now.Add(45*time.Millisecond))
	if got := m.snapshot(now.Add(time.Second), true); got.Supplement != "delivered" || *got.SupplementMs != 45 {
		t.Fatal(got)
	}
	rec.Mark(taskPhaseTurnCompleted)
	if got := m.snapshot(now, true); got.Stage != "finishing" {
		t.Fatal(got)
	}
}
