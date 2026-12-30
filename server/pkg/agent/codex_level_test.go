package agent

import (
	"context"
	"encoding/json"
	"log/slog"
	"testing"
	"time"
)

func TestCodexMonitorPatchFailure(t *testing.T) {
	c, _, _ := newTestCodexClient(t)
	var messages []Message
	c.onMessage = func(m Message) { messages = append(messages, m) }
	c.handleItemNotification("item/completed", map[string]any{"item": map[string]any{"type": "fileChange", "id": "p", "status": "failed"}})
	c.handleEvent(map[string]any{"type": "patch_apply_end", "success": false, "call_id": "q"})
	if len(messages) != 2 {
		t.Fatalf("expected two patch results: %+v", messages)
	}
	for _, m := range messages {
		if !m.SummaryOnly || m.Status != "failed" {
			t.Fatal(m)
		}
	}
}

func TestCodexMonitorProgress(t *testing.T) {
	c, _, _ := newTestCodexClient(t)
	var progress []string
	c.attachTurnHooks(codexTurnHooks{onMonitorActivity: func(id string, waiting bool) {
		if waiting {
			id += "+"
		}
		progress = append(progress, id)
	}})
	var result Message
	c.onMessage = func(m Message) { result = m }
	c.handleItemNotification("item/reasoning/summaryTextDelta", nil)
	wait := map[string]any{"item": map[string]any{"id": "w", "type": "collabAgentToolCall", "tool": "wait"}}
	c.handleItemNotification("item/started", wait)
	c.handleItemNotification("item/completed", wait)
	c.handleItemNotification("item/completed", map[string]any{"item": map[string]any{"type": "mcpToolCall", "id": "a", "status": "completed"}})
	c.handleItemNotification("item/started", map[string]any{"item": map[string]any{"type": "userMessage"}})
	c.detachTurnHooks()
	c.handleItemNotification("item/started", wait)
	if len(progress) != 4 || progress[0] != "" || progress[1] != "w+" || progress[2] != "w" || !result.SummaryOnly {
		t.Fatalf("progress=%v message=%+v", progress, result)
	}
}

func TestCodexCommandResultStatus(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, fields, want string
	}{
		{"failed", `"status":"failed"`, "failed"},
		{"declined", `"status":"declined"`, "failed"},
		{"nonzero", `"exitCode":3`, "failed"},
		{"legacy exit", `"exit_code":-1`, "failed"},
		{"explicit failure", `"success":false`, "failed"},
		{"success", `"exitCode":0,"status":"completed"`, ""},
		{"unknown", `"exitCode":null`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _, _ := newTestCodexClient(t)
			c.notificationProtocol = "unknown"
			var results []Message
			c.onMessage = func(m Message) { results = append(results, m) }
			c.handleLine(`{"method":"item/completed","params":{"item":{"type":"commandExecution","id":"cmd",` + tc.fields + `}}}`)
			c.handleLine(`{"method":"codex/event","params":{"msg":{"type":"exec_command_end","call_id":"cmd",` + tc.fields + `}}}`)
			if len(results) != 2 {
				t.Fatalf("got %d results, want 2", len(results))
			}
			for _, m := range results {
				if m.Type != MessageToolResult || m.Status != tc.want {
					t.Errorf("got %s status %q, want tool result status %q", m.Type, m.Status, tc.want)
				}
			}
		})
	}
}

func TestCodexTurnLevel(t *testing.T) {
	t.Parallel()
	const (
		thread  = `{"thread":{"id":"thr"},"model":"active","reasoningEffort":"low"}`
		catalog = `{"data":[{"model":"active","supportedReasoningEfforts":[{"reasoningEffort":"high"}]}]}`
	)
	for _, tc := range []struct {
		name                                string
		resume                              bool
		model, explicit, pending            string
		thread, catalog                     string
		wantModel, wantActual, wantOverride string
	}{
		{name: "deferred fresh", pending: "high", thread: thread, catalog: catalog, wantModel: "active", wantOverride: "high"},
		{name: "deferred resume", resume: true, pending: "high", thread: thread, catalog: catalog, wantModel: "active", wantOverride: "high"},
		{name: "unknown model", pending: "high", thread: `{"thread":{"id":"thr"}}`},
		{name: "other model supports it", pending: "high", thread: thread,
			catalog:   `{"data":[{"model":"other","supportedReasoningEfforts":[{"reasoningEffort":"high"}]}]}`,
			wantModel: "active", wantActual: "low"},
		{name: "unsupported", pending: "xhigh", thread: thread, catalog: catalog, wantModel: "active", wantActual: "low"},
		{name: "old server", pending: "high", thread: thread, catalog: "error", wantModel: "active", wantActual: "low"},
		{name: "no reply", pending: "high", thread: thread, catalog: "timeout", wantModel: "active", wantActual: "low"},
		{name: "unsafe token", pending: "bad value", thread: thread, wantModel: "active", wantActual: "low"},
		{name: "inherit", thread: thread, wantModel: "active", wantActual: "low"},
		{name: "explicit model", model: "active", explicit: "low", thread: thread,
			wantModel: "active", wantActual: "low", wantOverride: "low"},
		{name: "explicit without confirmation", model: "active", explicit: "high", thread: thread,
			wantModel: "active", wantOverride: "high"},
		{name: "explicit rejected upstream", model: "active", pending: "high", thread: thread,
			wantModel: "active", wantActual: "low"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			c, fs, _ := newTestCodexClient(t)
			opts := ExecOptions{Model: tc.model, ThinkingLevel: tc.explicit, PendingCodexLevel: tc.pending}
			method := "thread/start"
			if tc.resume {
				opts.ResumeSessionID = "thr"
				method = "thread/resume"
			}
			calls := 0
			opts.OnCodexLevel = func(model, actual string, applied bool) {
				calls++
				if model != tc.wantModel || actual != tc.wantActual || applied != (tc.wantOverride != "") {
					t.Errorf("got model %q actual %q applied %v, want %q %q %v", model, actual, applied, tc.wantModel, tc.wantActual, tc.wantOverride != "")
				}
			}

			script := []rpcResponse{{method: method, result: json.RawMessage(tc.thread)}}
			switch tc.catalog {
			case "", "timeout":
			case "error":
				script = append(script, rpcResponse{method: "model/list", errCode: -32601, errMsg: "unsupported"})
			default:
				script = append(script, rpcResponse{method: "model/list", result: json.RawMessage(tc.catalog)})
			}
			wait := drainRPCScript(t, c, fs, script)
			defer wait()
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			_, resumed, err := c.startOrResumeThread(ctx, opts, slog.Default())
			if err != nil || ctx.Err() != nil || resumed != tc.resume {
				t.Fatalf("thread setup: err=%v ctx=%v resumed=%v", err, ctx.Err(), resumed)
			}
			if calls != 1 {
				t.Fatalf("level callbacks = %d, want one", calls)
			}
			lines := fs.Lines()
			wantRequests := 1
			if tc.catalog != "" {
				wantRequests++
			}
			if len(lines) != wantRequests || len(c.pending) != 0 {
				t.Fatalf("requests=%d pending=%d, want %d and 0", len(lines), len(c.pending), wantRequests)
			}
			var req struct{ Params map[string]any }
			if err := json.Unmarshal([]byte(lines[0]), &req); err != nil {
				t.Fatal(err)
			}
			assertCodexThreadConfigEffort(t, method, req.Params, tc.explicit)
			turn := map[string]any{"input": "test"}
			applyCodexReasoningEffort(turn, c.turnLevel)
			assertCodexTurnEffort(t, "turn/start", turn, tc.wantOverride)
		})
	}
}

func TestCodexWarmFingerprintTracksPendingEffort(t *testing.T) {
	b := &codexBackend{}
	if b.warmFingerprint("codex", Command{}, nil, ExecOptions{PendingCodexLevel: "high"}) == b.warmFingerprint("codex", Command{}, nil, ExecOptions{}) {
		t.Fatal("a turn inheriting local settings would reuse a thread with an effort override")
	}
}

func TestCodexWarmTurnLevel(t *testing.T) {
	c, fs, _ := newTestCodexClient(t)
	wait := drainRPCScript(t, c, fs, []rpcResponse{
		{method: "thread/start", result: json.RawMessage(`{"thread":{"id":"thr"},"model":"active","reasoningEffort":"low"}`)},
		{method: "model/list", result: json.RawMessage(`{"data":[{"model":"active","supportedReasoningEfforts":[{"reasoningEffort":"high"}]}]}`)},
	})
	defer wait()
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	if _, _, err := c.startOrResumeThread(ctx, ExecOptions{PendingCodexLevel: "high"}, slog.Default()); err != nil {
		t.Fatal(err)
	}
	if c.turnLevel != "high" {
		t.Fatalf("initial turn level = %q", c.turnLevel)
	}
	var model, actual string
	opts := ExecOptions{OnCodexLevel: func(m, l string, applied bool) { model, actual = m, l }}
	if level := c.resolveTurnLevel(ctx, opts, nil); level != "" || model != "active" || actual != "low" {
		t.Fatalf("warm turn got override %q model %q confirmed effort %q", level, model, actual)
	}
}
