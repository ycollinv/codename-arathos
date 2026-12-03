import type { DmSession } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLiveCampaign } from "../app/live.ts";
import { useLogger } from "../app/logger-context.tsx";
import { useRealtimeStatus } from "../app/realtime-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { ApiError } from "../lib/api.ts";
import { campaignQuery } from "../lib/campaigns.ts";
import {
	endSession,
	regenerateCode,
	removeFromSession,
	sessionQuery,
	startSession,
} from "../lib/sessions.ts";
import { Dashboards, PlayerDashboard } from "./Dashboards.tsx";
import { NotFound } from "./NotFound.tsx";
import { Scenes } from "./Scenes.tsx";

/**
 * `/campaigns/:id/game` (E8.1): DMs always get the DM dashboard; players get theirs only
 * while a session is live and they have joined. Widgets and their grids are in
 * Dashboards.tsx (E8.2–E8.5).
 */
export function Game() {
	const { t } = useTranslation();
	const { campaignId } = useParams({ strict: false }) as { campaignId: string };
	const campaign = useQuery(campaignQuery(campaignId));
	const session = useQuery(sessionQuery(campaignId));
	const revoked = useLiveCampaign(campaignId);
	// While the live connection is down, controls wait (E12.4); the banner says why.
	const offline = useRealtimeStatus() === "reconnecting";

	if (revoked) return <NotFound />;
	const error = campaign.error ?? session.error;
	if (error instanceof ApiError && error.code === "common.not_found") return <NotFound />;
	if (campaign.isPending || session.isPending) return <Loading />;
	if (campaign.isError || session.isError)
		return <ErrorMessage error={error} onRetry={() => void session.refetch()} />;

	const view = session.data;
	return (
		<div inert={offline} aria-busy={offline} className="game">
			<h1>{t("game.title", { name: campaign.data.name })}</h1>
			{view.role === "dm" ? (
				<>
					<DmDashboard campaignId={campaignId} session={view} />
					<Dashboards campaignId={campaignId} />
					<Scenes campaignId={campaignId} />
				</>
			) : !view.live ? (
				<p role="status">{t("game.noSession")}</p>
			) : !view.joined ? (
				<p>
					{t("game.notJoined")} <Link to="/join">{t("game.join")}</Link>
				</p>
			) : (
				<PlayerDashboard campaignId={campaignId} />
			)}
		</div>
	);
}

function DmDashboard({ campaignId, session }: { campaignId: string; session: DmSession }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] });
	const meta = { campaignId };
	const start = useMutation({
		mutationFn: () => startSession(campaignId, logger.action("session.start_pressed", meta)),
		onSettled: () => void refresh(),
	});
	const regenerate = useMutation({
		mutationFn: () =>
			regenerateCode(campaignId, logger.action("session.regenerate_confirmed", meta)),
		onSettled: () => void refresh(),
	});
	const end = useMutation({
		mutationFn: () => endSession(campaignId, logger.action("session.end_confirmed", meta)),
		onSettled: () => void refresh(),
	});
	const remove = useMutation({
		mutationFn: ({ kind, id }: { kind: "members" | "displays"; id: string }) =>
			removeFromSession(
				campaignId,
				kind,
				id,
				logger.action("session.remove_confirmed", { ...meta, kind }),
			),
		onSettled: () => void refresh(),
	});
	const error = start.error ?? regenerate.error ?? end.error ?? remove.error;

	if (!session.live) {
		return (
			<section aria-label={t("game.session")} className="card">
				<h2>{t("game.session")}</h2>
				<p>{t("game.notLive")}</p>
				{error !== null && <ErrorMessage error={error} />}
				<Button data-variant="primary" onPress={() => start.mutate()} isPending={start.isPending}>
					{t("game.start")}
				</Button>
			</section>
		);
	}
	return (
		<>
			<section aria-label={t("game.session")} className="card">
				<h2>{t("game.session")}</h2>
				<p>
					{t("game.code")} <strong className="room-code">{session.code}</strong>
				</p>
				<p className="muted">{t("game.howToConnect", { code: session.code })}</p>
				{error !== null && <ErrorMessage error={error} />}
				<div className="toolbar">
					<ConfirmButton
						title={t("game.regenerateTitle")}
						body={t("game.regenerateBody")}
						confirmLabel={t("game.regenerate")}
						onConfirm={() => regenerate.mutate()}
						isPending={regenerate.isPending}
					>
						{t("game.regenerate")}
					</ConfirmButton>
					<ConfirmButton
						title={t("game.endTitle")}
						body={t("game.endBody")}
						confirmLabel={t("game.end")}
						onConfirm={() => end.mutate()}
						isPending={end.isPending}
					>
						{t("game.end")}
					</ConfirmButton>
				</div>
			</section>
			<section aria-label={t("game.table")} className="card">
				<h2>{t("game.table")}</h2>
				<h3>{t("game.displays")}</h3>
				{session.displays.length === 0 ? (
					<p className="muted">{t("game.noDisplays")}</p>
				) : (
					<ul aria-label={t("game.displays")}>
						{session.displays.map((display) => {
							const name = t("game.display", { n: display.number });
							return (
								<li key={display.id}>
									{name} <span className="badge">{t(`game.${display.presence}`)}</span>{" "}
									<Button onPress={() => remove.mutate({ kind: "displays", id: display.id })}>
										{t("game.remove", { name })}
									</Button>
								</li>
							);
						})}
					</ul>
				)}
				<h3>{t("game.members")}</h3>
				{session.members.length === 0 ? (
					<p className="muted">{t("game.noMembers")}</p>
				) : (
					<ul aria-label={t("game.members")}>
						{session.members.map((member) => (
							<li key={member.userId}>
								{member.username} <span className="badge">{t(`game.${member.presence}`)}</span>{" "}
								<Button onPress={() => remove.mutate({ kind: "members", id: member.userId })}>
									{t("game.remove", { name: member.username })}
								</Button>
							</li>
						))}
					</ul>
				)}
			</section>
		</>
	);
}
