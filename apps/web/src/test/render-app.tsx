import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { App } from "../app/App.tsx";
import { createQueryClient } from "../app/query-client.ts";
import { createAppRouter } from "../app/router.tsx";
import { createI18n } from "../i18n/i18n.ts";
import type { ClientLogger } from "../lib/logger.ts";
import { RealtimeClient } from "../lib/realtime.ts";
import { FakeSocket } from "./fake-socket.ts";

/** A logger that keeps entries in memory. */
export function memoryLogger(): ClientLogger & {
	entries: { level: string; event: string; meta?: unknown; correlationId?: string }[];
} {
	const entries: { level: string; event: string; meta?: unknown; correlationId?: string }[] = [];
	let n = 0;
	return {
		entries,
		log(level, event, meta, correlationId) {
			entries.push({ level, event, meta, ...(correlationId ? { correlationId } : {}) });
		},
		action(event, meta) {
			n += 1;
			const correlationId = `action-corr-${n}`;
			entries.push({ level: "info", event, meta, correlationId });
			return correlationId;
		},
		error(event, error, correlationId) {
			const errorName = error instanceof Error ? error.name : typeof error;
			entries.push({
				level: "error",
				event,
				meta: { errorName },
				...(correlationId ? { correlationId } : {}),
			});
		},
		flush: async () => {},
		flushNow() {},
		stop() {},
	};
}

const clients: RealtimeClient[] = [];

/**
 * Stops every test app's connection. Run after each test, so a reconnect timer left by one
 * test can't open a socket in the next.
 */
export function disconnectTestApps(): void {
	for (const client of clients.splice(0)) client.disconnect();
}

/** Renders the whole app at a path, as the browser would. */
export function renderApp(path = "/") {
	const logger = memoryLogger();
	const queryClient = createQueryClient(logger);
	const router = createAppRouter(
		{ queryClient, logger },
		createMemoryHistory({ initialEntries: [path] }),
	);
	const realtime = new RealtimeClient({
		logger,
		url: (userId) => `ws://test/api/ws?as=${userId}`,
		WebSocket: FakeSocket as unknown as new (url: string) => WebSocket,
	});
	clients.push(realtime);
	const view = render(
		<App
			i18n={createI18n()}
			queryClient={queryClient}
			logger={logger}
			router={router}
			realtime={realtime}
		/>,
	);
	return { ...view, logger, router, queryClient, realtime };
}
