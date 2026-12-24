package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	claudeSupplementInitializeID     = "multica-supplement-initialize"
	claudeSupplementHandshakeTimeout = 60 * time.Second
)

// All four context events support additionalContext; Stop uses decision/reason.
// https://code.claude.com/docs/en/hooks#add-context-for-claude
var claudeSupplementEvents = []string{"UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop"}

// Claude has no conditional, current-turn-only user input request. SDK hooks
// instead insert context while the provider is waiting at a turn boundary.
// A Stop hook with pending input continues the same loop; an empty Stop closes
// admission before releasing Claude. No supplement is ever a new user prompt.
// Wire contract: anthropics/claude-agent-sdk-python, _internal/query.py.
type claudeSupplementSession struct {
	ctx              context.Context
	mu               sync.Mutex
	active           bool
	started          bool
	ended            bool
	pending          []*claudeSupplementInput
	initialized      chan error
	shellCheckpoints bool
	liveShells       bool
	stopWake         chan struct{}
}

// Let Claude keep ownership of the original process, output and exit status.
// Only opt in for versions with the shell timer and full live-task snapshots.
func (s *claudeSupplementSession) configureShellWaits(version string, args, env []string) []string {
	v, err := parseSemver(version)
	if err != nil || v.lessThan(semver{2, 1, 336}) || slices.Contains(args, "--bare") {
		return env
	}
	const key = "CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS"
	disabled, _ := lastClaudeEnvValue(env, "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS")
	override, _ := lastClaudeEnvValue(env, key)
	if disabled != "" || override != "" {
		return env
	}
	s.shellCheckpoints = true
	return replaceEnvValue(env, key, "12000")
}

// background_tasks_changed replaces the entire live set. Ignore ambient
// watchers and child agents, which have their own lifecycle.
func (s *claudeSupplementSession) updateShells(line string) {
	if !s.shellCheckpoints {
		return
	}
	var snapshot struct {
		Tasks []struct {
			Type    string `json:"task_type"`
			Parent  string `json:"parent_task_id"`
			Ambient bool   `json:"ambient"`
		} `json:"tasks"`
	}
	if json.Unmarshal([]byte(line), &snapshot) != nil || snapshot.Tasks == nil {
		return
	}
	live := false
	for _, task := range snapshot.Tasks {
		if task.Type == "local_bash" && task.Parent == "" && !task.Ambient {
			live = true
			break
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.liveShells = live
	if !live {
		s.wakeStopLocked()
	}
}

func (s *claudeSupplementSession) hasLiveShells() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.liveShells
}

func (s *claudeSupplementSession) wakeStopLocked() {
	if s.stopWake != nil {
		close(s.stopWake)
		s.stopWake = nil
	}
}

type claudeSupplementInput struct {
	ctx     context.Context
	text    string
	done    chan error
	writing bool
}

func newClaudeSupplementSession(ctx context.Context) *claudeSupplementSession {
	return &claudeSupplementSession{ctx: ctx, initialized: make(chan error, 1)}
}

func (s *claudeSupplementSession) initialize(w io.Writer, timeout time.Duration) error {
	if timeout <= 0 {
		timeout = claudeSupplementHandshakeTimeout
	}
	ctx, cancel := context.WithTimeout(s.ctx, timeout)
	defer cancel()
	hooks := make(map[string]any, len(claudeSupplementEvents))
	for _, event := range claudeSupplementEvents {
		hooks[event] = []any{map[string]any{"hookCallbackIds": []string{"multica-supplement-" + event}}}
	}
	if err := writeClaudeFrame(w, map[string]any{
		"type": "control_request", "request_id": claudeSupplementInitializeID,
		"request": map[string]any{"subtype": "initialize", "hooks": hooks},
	}); err != nil {
		return err
	}
	select {
	case err := <-s.initialized:
		return err
	case <-ctx.Done():
		return fmt.Errorf("claude supplement initialization: %w", ctx.Err())
	}
}

func (s *claudeSupplementSession) handleResponse(raw json.RawMessage) {
	var response struct {
		RequestID string `json:"request_id"`
		Subtype   string `json:"subtype"`
		Error     string `json:"error"`
	}
	if json.Unmarshal(raw, &response) != nil || response.RequestID != claudeSupplementInitializeID {
		return
	}
	var err error
	if response.Subtype != "success" {
		err = fmt.Errorf("claude supplement initialization rejected: %s", response.Error)
	}
	select {
	case s.initialized <- err:
	default:
	}
}

func (s *claudeSupplementSession) ready() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.active && !s.ended && s.ctx.Err() == nil
}

func (s *claudeSupplementSession) supplement(ctx context.Context, text string) error {
	input := &claudeSupplementInput{ctx: ctx, text: text, done: make(chan error, 1)}
	s.mu.Lock()
	if err := ctx.Err(); err != nil {
		s.mu.Unlock()
		return err
	}
	if s.ended || s.ctx.Err() != nil {
		s.mu.Unlock()
		return context.Canceled
	}
	if !s.active {
		started := s.started
		s.mu.Unlock()
		if started {
			return context.Canceled
		}
		return errors.New("claude turn has not started")
	}
	s.pending = append(s.pending, input)
	s.wakeStopLocked()
	s.mu.Unlock()
	select {
	case err := <-input.done:
		return err
	case <-ctx.Done():
	case <-s.ctx.Done():
	}
	// Serialize cancellation with hook delivery. If delivery won, preserve its
	// outcome; otherwise remove the message so a later hook cannot replay it.
	s.mu.Lock()
	if input.writing {
		// Once a hook owns the frame, its write decides delivery. Cancellation
		// closes the process pipe; it must not report failure before that write.
		s.mu.Unlock()
		return <-input.done
	}
	defer s.mu.Unlock()
	select {
	case err := <-input.done:
		return err
	default:
	}
	for i, pending := range s.pending {
		if pending == input {
			s.pending = append(s.pending[:i], s.pending[i+1:]...)
			break
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.ctx.Err()
}

func (s *claudeSupplementSession) end() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ended, s.active = true, false
	s.wakeStopLocked()
	for _, input := range s.pending {
		input.done <- context.Canceled
	}
	s.pending = nil
	select {
	case s.initialized <- context.Canceled:
	default:
	}
}

// prepareHook claims pending input synchronously, but leaves pipe I/O to the
// caller's writer goroutine so stdout can keep draining under backpressure.
func (s *claudeSupplementSession) prepareHook(msg claudeSDKMessage) (func(io.Writer) error, bool) {
	var req struct {
		Subtype    string `json:"subtype"`
		CallbackID string `json:"callback_id"`
		Input      struct {
			Event   string `json:"hook_event_name"`
			AgentID string `json:"agent_id"`
		} `json:"input"`
	}
	if json.Unmarshal(msg.Request, &req) != nil || req.Subtype != "hook_callback" {
		return nil, false
	}
	s.mu.Lock()
	// Hook registrations are inherited by subagents. Only the main loop may
	// consume instructions addressed to this Multica task.
	owned := slices.Contains(claudeSupplementEvents, req.Input.Event) && req.CallbackID == "multica-supplement-"+req.Input.Event
	main := owned && req.Input.AgentID == "" && msg.ParentToolUseID == ""
	// A stop proposed before the shell finished needs another turn of the
	// same loop even if the result arrives while we wait. Keep the scanner
	// free to observe completion and wake immediately on human input.
	if main && req.Input.Event == "Stop" && s.liveShells && !s.ended && len(s.pending) == 0 {
		if s.stopWake == nil {
			s.stopWake = make(chan struct{})
		}
		wake := s.stopWake
		s.mu.Unlock()
		return func(w io.Writer) error {
			timer := time.NewTimer(10 * time.Second)
			defer timer.Stop()
			select {
			case <-wake:
			case <-timer.C:
			case <-s.ctx.Done():
			}
			s.mu.Lock()
			return s.hookReplyLocked(msg.RequestID, "Stop", true, true)(w)
		}, true
	}
	return s.hookReplyLocked(msg.RequestID, req.Input.Event, main, false), true
}

// Takes ownership of s.mu and releases it before any pipe write.
func (s *claudeSupplementSession) hookReplyLocked(requestID, event string, main, recheck bool) func(io.Writer) error {
	defer s.mu.Unlock()
	output := map[string]any{}
	var delivered []*claudeSupplementInput
	if main && !s.ended && s.ctx.Err() == nil {
		s.started = true
		var texts []string
		if s.shellCheckpoints && event == "UserPromptSubmit" {
			texts = append(texts, "Long foreground Bash and PowerShell commands may automatically continue in the background. Keep this turn open. Do not relaunch them or start dependent steps until you verify their exit status and output. While waiting, check progress in separate foreground calls lasting at most 10 seconds each so human corrections can reach you. Do not detach processes or start new background agents.")
		}
		if event == "Stop" && (s.liveShells || recheck) {
			texts = append(texts, "A shell command was still running when you tried to finish. Check its status and collect the result before finishing. Do not rerun it. If still running, wait in steps of at most 10 seconds.")
		}
		for _, input := range s.pending {
			if err := input.ctx.Err(); err != nil {
				input.done <- err
				continue
			}
			delivered = append(delivered, input)
			input.writing = true
			texts = append(texts, input.text)
		}
		s.pending = nil
		s.active = event != "Stop" || len(texts) > 0
		if len(texts) > 0 {
			text := strings.Join(texts, "\n\n")
			if event == "Stop" {
				output = map[string]any{"decision": "block", "reason": text}
			} else {
				output["hookSpecificOutput"] = map[string]any{"hookEventName": event, "additionalContext": text}
			}
		}
	}
	frame := map[string]any{
		"type":     "control_response",
		"response": map[string]any{"subtype": "success", "request_id": requestID, "response": output},
	}
	return func(w io.Writer) error {
		err := writeClaudeFrame(w, frame)
		for _, input := range delivered {
			input.done <- err
		}
		return err
	}
}

func writeClaudeFrame(w io.Writer, frame any) error {
	return json.NewEncoder(w).Encode(frame)
}

// The initial prompt and SDK control replies share stdin. Serialize entire
// frames, including prompts larger than a pipe's atomic-write limit.
type claudeInputWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func (w *claudeInputWriter) Write(data []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.w.Write(data)
}
