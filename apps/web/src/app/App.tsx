import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import type { i18n } from "i18next";
import { I18nextProvider } from "react-i18next";
import { LoggerContext } from "./logger-context.tsx";
import type { createAppRouter, RouterContext } from "./router.tsx";

interface AppProps extends RouterContext {
	i18n: i18n;
	router: ReturnType<typeof createAppRouter>;
}

export function App({ i18n, queryClient, logger, router }: AppProps) {
	return (
		<I18nextProvider i18n={i18n}>
			<QueryClientProvider client={queryClient}>
				<LoggerContext.Provider value={logger}>
					<RouterProvider router={router} />
				</LoggerContext.Provider>
			</QueryClientProvider>
		</I18nextProvider>
	);
}
