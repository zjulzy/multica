import { describe, expect, it, vi } from "vitest";
import { FrozenPageLifecycle } from "./frozen-page-lifecycle";
import { frozenRealtime } from "./frozen-page-realtime";

describe("frozen issue realtime", () => {
  it("disconnects page subscriptions while hidden and resubscribes on return", () => {
    const unsubscribe = vi.fn();
    const disconnectReconnect = vi.fn();
    const disconnectTask = vi.fn();
    const ws = { collabUrl: "ws://localhost/collab", subscribeTask: vi.fn(() => disconnectTask), subscribe: vi.fn(() => unsubscribe), onReconnect: vi.fn(() => disconnectReconnect), subscribeStatus: vi.fn(() => vi.fn()), getStatus: () => "connected" as const };
    const lifecycle = new FrozenPageLifecycle();
    const gated = frozenRealtime(ws, lifecycle);
    expect(gated.collabUrl).toBe(ws.collabUrl);
    gated.subscribeTask("task", vi.fn());
    const handler = vi.fn();
    const reconnect = vi.fn();
    const untrack = gated.subscribe("comment:created", handler);
    const untrackReconnect = gated.onReconnect(reconnect);
    expect(ws.subscribe).toHaveBeenCalledTimes(1);
    lifecycle.setVisible(false);
    expect(disconnectTask).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(disconnectReconnect).toHaveBeenCalledTimes(1);
    lifecycle.setVisible(true);
    expect(ws.subscribeTask).toHaveBeenCalledTimes(2);
    expect(ws.subscribe).toHaveBeenCalledTimes(2);
    expect(ws.onReconnect).toHaveBeenCalledTimes(2);
    untrack(); untrackReconnect();
    lifecycle.dispose();
    expect(disconnectTask).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(disconnectReconnect).toHaveBeenCalledTimes(2);
  });
});
