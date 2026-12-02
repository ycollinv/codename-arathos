import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import type { i18n } from "i18next";
import { I18nextProvider } from "react-i18next";
import type { RealtimeClient } from "../lib/realtime.ts";
import { LoggerContext } from "./logger-context.tsx";
import { RealtimeContext } from "./realtime-context.tsx";
import type { createAppRouter, RouterContext } from "./router.tsx";

interface AppProps extends RouterContext {
	i18n: i18n;
	router: ReturnType<typeof createAppRouter>;
	realtime: RealtimeClient;
}

export function App({ i18n, queryClient, logger, router, realtime }: AppProps) {
	return (
		<I18nextProvider i18n={i18n}>
			<QueryClientProvider client={queryClient}>
				<LoggerContext.Provider value={logger}>
					<RealtimeContext.Provider value={realtime}>
						<RouterProvider router={router} />
					</RealtimeContext.Provider>
				</LoggerContext.Provider>
			</QueryClientProvider>
		</I18nextProvider>
	);
}
