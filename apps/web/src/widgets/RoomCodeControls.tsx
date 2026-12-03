import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { regenerateCode, sessionQuery } from "../lib/sessions.ts";

/**
 * The room code widget's DM controls (E9.1): the code, both shortcut links to copy, and a
 * new code (E7.6). The display view shows the code and the join link.
 */
export function RoomCodeControls({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const session = useQuery(sessionQuery(campaignId));
	const regenerate = useMutation({
		mutationFn: () =>
			regenerateCode(campaignId, logger.action("session.regenerate_confirmed", { campaignId })),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] }),
	});
	const view = session.data;
	if (view === undefined || view.role !== "dm") return null;
	if (!view.live || view.code === null) return <p className="muted">{t("game.notLive")}</p>;
	const origin = window.location.origin;
	return (
		<>
			<p>
				{t("game.code")} <strong className="room-code">{view.code}</strong>
			</p>
			<CopyLink label={t("roomCode.joinLink")} link={`${origin}/join/${view.code}`} />
			<CopyLink label={t("roomCode.displayLink")} link={`${origin}/display/${view.code}`} />
			{regenerate.error !== null && <ErrorMessage error={regenerate.error} />}
			<ConfirmButton
				title={t("game.regenerateTitle")}
				body={t("game.regenerateBody")}
				confirmLabel={t("game.regenerate")}
				onConfirm={() => regenerate.mutate()}
				isPending={regenerate.isPending}
			>
				{t("game.regenerate")}
			</ConfirmButton>
		</>
	);
}

function CopyLink({ label, link }: { label: string; link: string }) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState(false);
	return (
		<p>
			{label} <code>{link}</code>{" "}
			<Button
				onPress={() => {
					void navigator.clipboard
						?.writeText(link)
						.then(() => setCopied(true))
						.catch(() => undefined);
				}}
			>
				{copied ? t("roomCode.copied") : t("roomCode.copy", { label })}
			</Button>
		</p>
	);
}
