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
	useRouterState,
} from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { Button, type Key, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { ApiError } from "../lib/api.ts";
import { accountsQuery, fetchMe, meQuery, signOut, switchToAccount } from "../lib/auth.ts";
import type { ClientLogger } from "../lib/logger.ts";
import { clearTabAccount, getTabAccount } from "../lib/tab-account.ts";
import { AcceptInvite } from "../routes/AcceptInvite.tsx";
import { Account } from "../routes/Account.tsx";
import { AdminBackup } from "../routes/admin/AdminBackup.tsx";
import { AdminInvites } from "../routes/admin/AdminInvites.tsx";
import { AdminLogs } from "../routes/admin/AdminLogs.tsx";
import { AdminPages } from "../routes/admin/AdminPages.tsx";
import { AdminUsers } from "../routes/admin/AdminUsers.tsx";
import { Campaign } from "../routes/Campaign.tsx";
import { CampaignSettings } from "../routes/CampaignSettings.tsx";
import { Display } from "../routes/Display.tsx";
import { Game } from "../routes/Game.tsx";
import { Home } from "../routes/Home.tsx";
import { Join } from "../routes/Join.tsx";
import { NewPage } from "../routes/NewPage.tsx";
import { NotFound } from "../routes/NotFound.tsx";
import { Page } from "../routes/Page.tsx";
import { ResetPassword } from "../routes/ResetPassword.tsx";
import { SignIn } from "../routes/SignIn.tsx";
import { WikiHome } from "../routes/WikiHome.tsx";
import { WikiSearch } from "../routes/WikiSearch.tsx";
import { EditingProvider } from "./editing.tsx";
import { useLogger } from "./logger-context.tsx";
import { useRealtime, useRealtimeStatus } from "./realtime-context.tsx";

export interface RouterContext {
	queryClient: QueryClient;
	logger: ClientLogger;
}

function Navigation() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const router = useRouter();
	// A tab with no account of its own (on sign-in, or after signing out) shows no one.
	const hasAccount = getTabAccount() !== undefined;
	// Re-checked when the tab regains focus, and after any "not signed in" or "no access"
	// answer (see query-client.ts): the account may have been signed out in another tab.
	const me = useQuery({ ...meQuery, enabled: hasAccount, refetchOnWindowFocus: "always" });
	const accounts = useQuery({ ...accountsQuery, enabled: hasAccount });
	const signedOut = me.error instanceof ApiError && me.error.code === "auth.unauthenticated";
	const user = !hasAccount || signedOut ? null : me.data;

	// When this tab's user changes, run the route guards again: an admin page becomes a 404
	// for a player, and a signed-out tab goes to sign-in.
	const identity =
		user === undefined ? undefined : user === null ? "none" : `${user.id}:${user.isAdmin}`;
	const previous = useRef(identity);
	useEffect(() => {
		if (identity === undefined) return;
		if (previous.current !== undefined && previous.current !== identity) void router.invalidate();
		previous.current = identity;
	}, [identity, router]);

	// One WebSocket per tab, as this tab's account (E10.1). When the server closes it because
	// the session ended (signed out elsewhere, password changed, account disabled), the tab
	// goes to sign-in as if it had signed out here.
	const realtime = useRealtime();
	const userId = user?.id;
	useEffect(() => {
		if (userId === undefined) {
			realtime.disconnect();
			return;
		}
		realtime.connect(userId);
		return realtime.onSignedOut(() => {
			clearTabAccount();
			queryClient.clear();
			router.history.push("/sign-in");
		});
	}, [realtime, userId, queryClient, router]);

	const signOutMutation = useMutation({
		mutationFn: () => signOut(logger.action("auth.sign_out_pressed")),
		onSettled: () => {
			clearTabAccount();
			queryClient.clear();
			router.history.push("/sign-in");
		},
	});

	if (user === undefined || user === null) return null;
	const others = (accounts.data?.accounts ?? []).filter((account) => account.id !== user.id);

	const onAction = (key: Key) => {
		const action = String(key);
		if (action === "sign-out") return signOutMutation.mutate();
		if (action === "add") {
			logger.action("auth.add_account_pressed");
			return router.history.push("/sign-in");
		}
		const target = others.find((account) => `switch:${account.id}` === action);
		if (target !== undefined) {
			logger.action("auth.account_switched");
			switchToAccount(queryClient, target);
			void router.invalidate();
		}
	};

	return (
		<nav aria-label={t("nav.label")}>
			<Link to="/">{t("nav.home")}</Link> <Link to="/wiki">{t("nav.wiki")}</Link>{" "}
			<Link to="/join">{t("nav.join")}</Link> <Link to="/account">{t("nav.account")}</Link>{" "}
			{user.isAdmin && <Link to="/admin/users">{t("nav.admin")}</Link>}{" "}
			<MenuTrigger>
				<Button>{t("nav.accountMenu", { username: user.username })}</Button>
				<Popover>
					<Menu onAction={onAction}>
						{others.map((account) => (
							<MenuItem key={account.id} id={`switch:${account.id}`}>
								{t("nav.switchTo", { username: account.username })}
							</MenuItem>
						))}
						<MenuItem id="add">{t("nav.addAccount")}</MenuItem>
						<MenuItem id="sign-out">{t("nav.signOut")}</MenuItem>
					</Menu>
				</Popover>
			</MenuTrigger>
		</nav>
	);
}

/** Says so while the live connection is lost; it reconnects by itself (E10.2). */
function ConnectionBanner() {
	const { t } = useTranslation();
	const status = useRealtimeStatus();
	// A live region that is always there, so screen readers announce the message when it appears.
	return (
		<div aria-live="polite" className="connection-banner">
			{status === "reconnecting" ? t("realtime.reconnecting") : null}
		</div>
	);
}

function RootLayout() {
	const { t } = useTranslation();
	const offline = useRealtimeStatus() === "reconnecting";
	const pathname = useRouterState({ select: (state) => state.location.pathname });
	// A display is a screen at the table: no header, no account (E7.2).
	if (pathname === "/display" || pathname.startsWith("/display/")) return <Outlet />;
	return (
		<>
			<a href="#main" className="skip-link">
				{t("app.skipToContent")}
			</a>
			<header className="app-header">
				<Link to="/" className="app-name">
					{t("app.name")}
				</Link>
				<Navigation />
			</header>
			<ConnectionBanner />
			<EditingProvider>
				{(editing) => (
					// While reconnecting, controls wait; open editors stay usable (E10.2, E10.5).
					<main id="main" className="app-main" inert={offline && !editing} aria-busy={offline}>
						<Outlet />
					</main>
				)}
			</EditingProvider>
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
const campaignRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/campaigns/$campaignId",
	component: Campaign,
});
const campaignSettingsRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/campaigns/$campaignId/settings",
	component: CampaignSettings,
});
const pageRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/campaigns/$campaignId/pages/$pageId",
	component: Page,
});
const gameRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/campaigns/$campaignId/game",
	component: Game,
});
const joinRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/join",
	component: Join,
});
const joinCodeRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/join/$code",
	component: Join,
});
// Displays need no account (E7.2).
const displayRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/display",
	component: Display,
});
const displayCodeRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/display/$code",
	component: Display,
});
const wikiRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/wiki",
	component: WikiHome,
});
const searchRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/campaigns/$campaignId/search",
	validateSearch: z.object({ q: z.string().optional() }),
	component: WikiSearch,
});
const newPageRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/campaigns/$campaignId/new-page",
	validateSearch: z.object({ title: z.string().optional() }),
	component: NewPage,
});
const accountRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/account",
	component: Account,
});
function AdminLayout() {
	const { t } = useTranslation();
	return (
		<>
			<nav aria-label={t("admin.nav.label")} className="subnav">
				<Link to="/admin/users">{t("admin.nav.users")}</Link>{" "}
				<Link to="/admin/invites">{t("admin.nav.invites")}</Link>{" "}
				<Link to="/admin/pages">{t("admin.nav.pages")}</Link>{" "}
				<Link to="/admin/logs">{t("admin.nav.logs")}</Link>{" "}
				<Link to="/admin/backup">{t("admin.nav.backup")}</Link>
			</nav>
			<Outlet />
		</>
	);
}

/** The admin dashboard (stories E1.2–E1.7). Its pages don't exist for anyone else. */
const adminRoute = createRoute({
	getParentRoute: () => signedInRoute,
	path: "/admin",
	beforeLoad: ({ context }) => {
		if (!context.me.isAdmin) throw notFound();
	},
	component: AdminLayout,
});
const adminIndexRoute = createRoute({
	getParentRoute: () => adminRoute,
	path: "/",
	beforeLoad: () => {
		throw redirect({ to: "/admin/users" });
	},
});
const adminUsersRoute = createRoute({
	getParentRoute: () => adminRoute,
	path: "/users",
	component: AdminUsers,
});
const adminInvitesRoute = createRoute({
	getParentRoute: () => adminRoute,
	path: "/invites",
	component: AdminInvites,
});
const adminPagesRoute = createRoute({
	getParentRoute: () => adminRoute,
	path: "/pages",
	component: AdminPages,
});
const adminLogsRoute = createRoute({
	getParentRoute: () => adminRoute,
	path: "/logs",
	component: AdminLogs,
});
const adminBackupRoute = createRoute({
	getParentRoute: () => adminRoute,
	path: "/backup",
	component: AdminBackup,
});

const resetPasswordRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/reset-password/$token",
	component: ResetPassword,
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
	signedInRoute.addChildren([
		homeRoute,
		accountRoute,
		campaignRoute,
		campaignSettingsRoute,
		pageRoute,
		newPageRoute,
		wikiRoute,
		searchRoute,
		gameRoute,
		joinRoute,
		joinCodeRoute,
		adminRoute.addChildren([
			adminIndexRoute,
			adminUsersRoute,
			adminInvitesRoute,
			adminPagesRoute,
			adminLogsRoute,
			adminBackupRoute,
		]),
	]),
	signInRoute,
	inviteRoute,
	resetPasswordRoute,
	displayRoute,
	displayCodeRoute,
]);

export function createAppRouter(context: RouterContext, history?: RouterHistory) {
	const router = createRouter({
		routeTree,
		context,
		...(history === undefined ? {} : { history }),
	});
	// Navigation is logged by path only; paths hold ids, never titles. Invite and reset
	// tokens are credentials, so they are left out.
	router.subscribe("onResolved", (event) => {
		const to = event.toLocation.pathname
			.replace(/^\/invite\/.+/, "/invite/:token")
			.replace(/^\/reset-password\/.+/, "/reset-password/:token");
		context.logger.log("info", "nav.resolved", { to });
	});
	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof createAppRouter>;
	}
}
