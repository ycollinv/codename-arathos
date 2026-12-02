import type { QueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	createRoute,
	createRouter,
	type ErrorComponentProps,
	Link,
	Outlet,
	type RouterHistory,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import type { ClientLogger } from "../lib/logger.ts";
import { Home } from "../routes/Home.tsx";
import { NotFound } from "../routes/NotFound.tsx";
import { useLogger } from "./logger-context.tsx";

export interface RouterContext {
	queryClient: QueryClient;
	logger: ClientLogger;
}

function RootLayout() {
	const { t } = useTranslation();
	return (
		<>
			<a href="#main">{t("app.skipToContent")}</a>
			<header>
				<Link to="/">{t("app.name")}</Link>
			</header>
			<main id="main">
				<Outlet />
			</main>
		</>
	);
}

function RouteError({ error, reset }: ErrorComponentProps) {
	const logger = useLogger();
	useEffect(() => logger.error("app.route_error", error), [logger, error]);
	return <ErrorMessage error={error} onRetry={reset} />;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
	component: RootLayout,
	notFoundComponent: NotFound,
	errorComponent: RouteError,
});

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Home });

const routeTree = rootRoute.addChildren([indexRoute]);

export function createAppRouter(context: RouterContext, history?: RouterHistory) {
	const router = createRouter({
		routeTree,
		context,
		...(history === undefined ? {} : { history }),
	});
	// Navigation is logged by path only; paths hold ids, never titles.
	router.subscribe("onResolved", (event) => {
		context.logger.log("info", "nav.resolved", { to: event.toLocation.pathname });
	});
	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof createAppRouter>;
	}
}
