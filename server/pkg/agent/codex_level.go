package agent

import (
	"context"
	"encoding/json"
	"time"
)

// Keep only the confirmed defaults across turns, never the thread transcript.
type codexThreadSelection struct {
	Model           string `json:"model"`
	ReasoningEffort string `json:"reasoningEffort"`
}

// Only the active app-server knows which model a local default or resumed
// thread actually selected. Keep a deferred effort out of thread config.
func (c *codexClient) resolveTurnLevel(ctx context.Context, opts ExecOptions, result json.RawMessage) string {
	// A warm turn skips thread setup but still needs its own override and
	// monitor callback. Only a fresh setup replaces the thread defaults.
	if result != nil {
		var selection codexThreadSelection
		if err := json.Unmarshal(result, &selection); err != nil {
			selection = codexThreadSelection{}
		}
		c.threadSelection = selection
	}
	thread := c.threadSelection
	level := opts.ThinkingLevel
	pending := opts.PendingCodexLevel
	if opts.Model == "" && level == "" && thread.Model != "" && pending != "" &&
		IsKnownThinkingValue("codex", pending) && c.modelSupportsLevel(ctx, thread.Model, pending) {
		level = pending
	}
	if opts.OnCodexLevel != nil {
		actual := thread.ReasoningEffort
		if level != "" && actual != level {
			actual = ""
		}
		opts.OnCodexLevel(thread.Model, actual, level != "")
	}
	return level
}

func (c *codexClient) modelSupportsLevel(ctx context.Context, model, level string) bool {
	// Capability discovery must not hold up the task on older servers.
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	raw, err := c.request(ctx, "model/list", map[string]any{})
	if err != nil {
		return false
	}
	var catalog struct {
		Data []struct {
			Model   string `json:"model"`
			Efforts []struct {
				Effort string `json:"reasoningEffort"`
			} `json:"supportedReasoningEfforts"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &catalog); err != nil {
		return false
	}
	for _, entry := range catalog.Data {
		if entry.Model != model {
			continue
		}
		for _, effort := range entry.Efforts {
			if effort.Effort == level {
				return true
			}
		}
	}
	return false
}
