import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	createRoute,
	createRouter,
	type ErrorComponentProps,
	Link,
	notFound,
	Outlet,
	type RouterHistory,
	redirect,
	useRouter,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { fetchMe, meQuery, signOut } from "../lib/auth.ts";
import type { ClientLogger } from "../lib/logger.ts";
import { AcceptInvite } from "../routes/AcceptInvite.tsx";
import { Account } from "../routes/Account.tsx";
import { AdminInvites } from "../routes/AdminInvites.tsx";
import { Home } from "../routes/Home.tsx";
import { NotFound } from "../routes/NotFound.tsx";
import { SignIn } from "../routes/SignIn.tsx";
import { useLogger } from "./logger-context.tsx";

export interface RouterContext {
	queryClient: QueryClient;
	logger: ClientLogger;
}

function Navigation() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const router = useRouter();
	// Reads the cached user only; the route guards are what fetch it.
	const me = useQuery({ ...meQuery, enabled: false });
	const signOutMutation = useMutation({
		mutationFn: () => signOut(logger.action("auth.sign_out_pressed")),
		onSettled: () => {
			queryClient.clear();
			router.history.push("/sign-in");
		},
	});

	if (me.data === undefined) return null;
	return (
		<nav aria-label={t("nav.label")}>
			<Link to="/">{t("nav.home")}</Link> <Link to="/account">{t("nav.account")}</Link>{" "}
			{me.data.isAdmin && <Link to="/admin/invites">{t("nav.invites")}</Link>}{" "}
			<Button onPress={() => signOutMutation.mutate()} isPending={signOutMutation.isPending}>
				{t("nav.signOut")}
			</Button>
		</nav>
	);
}

function RootLayout() {
	const { t } = useTranslation();
	return (
		<>
			<a href="#main">{t("app.skipToContent")}</a>
			<header>
				<Link to="/">{t("app.name")}</Link>
				<Navigation />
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

/** Everything under this layout needs a signed-in user; others go to sign-in and back. */
const signedInRoute = createRoute({
	getParentRoute: () => rootRoute,
	id: "signed-in",
	beforeLoad: async ({ context, location }) => {
		const me = await fetchMe(context.queryClient);
		if (me === null) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
		return { me };
	},
});

const homeRoute = createRoute({ getParentRoute: () => signedInRoute, path: "/", component: Home });
const accountRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/account",
	component: Account,
});
const adminInvitesRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/admin/invites",
	// Admin pages don't exist for anyone else.
	beforeLoad: ({ context }) => {
		if (!context.me.isAdmin) throw notFound();
	},
	component: AdminInvites,
});

const signInRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/sign-in",
	validateSearch: z.object({ redirect: z.string().optional() }),
	component: SignIn,
});

const inviteRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/invite/$token",
	component: AcceptInvite,
});

const routeTree = rootRoute.addChildren([
	signedInRoute.addChildren([homeRoute, accountRoute, adminInvitesRoute]),
	signInRoute,
	inviteRoute,
]);

export function createAppRouter(context: RouterContext, history?: RouterHistory) {
	const router = createRouter({
		routeTree,
		context,
		...(history === undefined ? {} : { history }),
	});
	// Navigation is logged by path only; paths hold ids, never titles. Invite tokens are
	// credentials, so they are left out.
	router.subscribe("onResolved", (event) => {
		const path = event.toLocation.pathname;
		const to = path.startsWith("/invite/") ? "/invite/:token" : path;
		context.logger.log("info", "nav.resolved", { to });
	});
	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof createAppRouter>;
	}
}
