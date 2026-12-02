import { type AdminInvite, invitePath } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../../app/logger-context.tsx";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import { Loading } from "../../components/Loading.tsx";
import { OneTimeLink } from "../../components/OneTimeLink.tsx";
import { adminInvitesQuery, createInvite, revokeInvite } from "../../lib/auth.ts";
import { formatDateTime } from "../../lib/format.ts";

/** Invite links (story E1.2): create one (shown once), see each one's status, revoke. */
export function AdminInvites() {
	const { t, i18n } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const invites = useQuery(adminInvitesQuery);
	const [newLink, setNewLink] = useState<string>();

	const refresh = () => queryClient.invalidateQueries({ queryKey: adminInvitesQuery.queryKey });
	const create = useMutation({
		mutationFn: () => createInvite(logger.action("admin.invite_create_submitted")),
		onSuccess: ({ token }) => {
			setNewLink(`${window.location.origin}${invitePath(token)}`);
			void refresh();
		},
	});
	const revoke = useMutation({
		mutationFn: (id: string) =>
			revokeInvite(id, logger.action("admin.invite_revoke_submitted", { inviteId: id })),
		onSuccess: () => void refresh(),
	});

	const date = (timestamp: number) => formatDateTime(timestamp, i18n.language);
	const status = (invite: AdminInvite) =>
		invite.status === "used" && invite.usedBy !== null
			? t("admin.invites.usedBy", { username: invite.usedBy.username })
			: t(`admin.invites.status.${invite.status}`);

	return (
		<>
			<h1>{t("admin.invites.title")}</h1>
			<Button onPress={() => create.mutate()} isPending={create.isPending}>
				{t("admin.invites.create")}
			</Button>
			{create.isError && <ErrorMessage error={create.error} />}
			{newLink !== undefined && (
				<OneTimeLink
					label={t("admin.invites.newLink")}
					link={newLink}
					note={t("admin.invites.shownOnce")}
				/>
			)}

			{invites.isPending && <Loading />}
			{invites.isError && (
				<ErrorMessage error={invites.error} onRetry={() => void invites.refetch()} />
			)}
			{invites.isSuccess && invites.data.length === 0 && <p>{t("admin.invites.empty")}</p>}
			{invites.isSuccess && invites.data.length > 0 && (
				<table>
					<thead>
						<tr>
							<th scope="col">{t("admin.invites.created")}</th>
							<th scope="col">{t("admin.invites.expires")}</th>
							<th scope="col">{t("admin.invites.statusHeader")}</th>
							<th scope="col">{t("admin.invites.actions")}</th>
						</tr>
					</thead>
					<tbody>
						{invites.data.map((invite) => (
							<tr key={invite.id}>
								<td>{date(invite.createdAt)}</td>
								<td>{date(invite.expiresAt)}</td>
								<td>{status(invite)}</td>
								<td>
									{invite.status === "pending" && (
										<Button onPress={() => revoke.mutate(invite.id)} isPending={revoke.isPending}>
											{t("admin.invites.revoke")}
										</Button>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			{revoke.isError && <ErrorMessage error={revoke.error} />}
		</>
	);
}
