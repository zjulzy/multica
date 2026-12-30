import type { WSContextValue } from "@multica/core/realtime";
import type { FrozenPageLifecycle } from "./frozen-page-lifecycle";

export function frozenRealtime(ws: WSContextValue, lifecycle: FrozenPageLifecycle): WSContextValue {
  return {
    collabUrl: ws.collabUrl,
    subscribeTask: (id, onSubscribed) => lifecycle.track(() => ws.subscribeTask(id, onSubscribed)),
    subscribe: (event, handler) => lifecycle.track(() => ws.subscribe(event, handler)),
    onReconnect: (handler) => lifecycle.track(() => ws.onReconnect(handler)),
    subscribeStatus: (listener) => lifecycle.track(() => ws.subscribeStatus(listener)),
    getStatus: ws.getStatus,
  };
}
