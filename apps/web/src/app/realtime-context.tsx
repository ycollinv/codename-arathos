import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import type { RealtimeClient, RealtimeStatus, TopicHandlers } from "../lib/realtime.ts";

export const RealtimeContext = createContext<RealtimeClient | null>(null);

export function useRealtime(): RealtimeClient {
	const realtime = useContext(RealtimeContext);
	if (realtime === null) throw new Error("useRealtime needs a RealtimeContext provider");
	return realtime;
}

export function useRealtimeStatus(): RealtimeStatus {
	const realtime = useRealtime();
	return useSyncExternalStore(
		(listener) => realtime.onStatusChange(listener),
		() => realtime.status,
	);
}

/** Follows a topic while the component is shown; `undefined` follows nothing. */
export function useTopic(topic: string | undefined, handlers: TopicHandlers): void {
	const realtime = useRealtime();
	// The latest handlers, without resubscribing on every render.
	const latest = useRef(handlers);
	latest.current = handlers;
	useEffect(() => {
		if (topic === undefined) return;
		return realtime.subscribe(topic, {
			onSnapshot: (data) => latest.current.onSnapshot?.(data),
			onEvent: (type, payload) => latest.current.onEvent?.(type, payload),
			onRevoked: () => latest.current.onRevoked?.(),
		});
	}, [realtime, topic]);
}
