import { type AdminUser, resetPasswordPath } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../../app/logger-context.tsx";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import { Loading } from "../../components/Loading.tsx";
import { OneTimeLink } from "../../components/OneTimeLink.tsx";
import { adminUsersQuery, createResetLink, disableUser, enableUser } from "../../lib/admin.ts";
import { formatDateTime } from "../../lib/format.ts";

/** Users (stories E1.3, E1.4): status, disable and re-enable, one-time reset links. */
export function AdminUsers() {
	const { t, i18n } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const users = useQuery(adminUsersQuery);
	const [reset, setReset] = useState<{ username: string; link: string }>();

	const refresh = () => queryClient.invalidateQueries({ queryKey: adminUsersQuery.queryKey });
	const toggle = useMutation({
		mutationFn: (user: AdminUser) => {
			const correlationId = logger.action(
				user.disabledAt === null ? "admin.user_disable_pressed" : "admin.user_enable_pressed",
				{
					targetUserId: user.id,
				},
			);
			return user.disabledAt === null
				? disableUser(user.id, correlationId)
				: enableUser(user.id, correlationId);
		},
		onSettled: () => void refresh(),
	});
	const resetLink = useMutation({
		mutationFn: (user: AdminUser) =>
			createResetLink(
				user.id,
				logger.action("admin.reset_link_pressed", { targetUserId: user.id }),
			).then((r) => ({
				username: user.username,
				link: `${window.location.origin}${resetPasswordPath(r.token)}`,
			})),
		onSuccess: setReset,
	});

	const date = (timestamp: number | null) =>
		timestamp === null ? t("admin.users.never") : formatDateTime(timestamp, i18n.language);
	const status = (user: AdminUser) =>
		user.isAdmin
			? t("admin.users.status.admin")
			: user.disabledAt === null
				? t("admin.users.status.active")
				: t("admin.users.status.disabled");

	return (
		<>
			<h1>{t("admin.users.title")}</h1>
			{reset !== undefined && (
				<OneTimeLink
					label={t("admin.users.resetLinkFor", { username: reset.username })}
					link={reset.link}
					note={t("admin.users.resetShownOnce")}
				/>
			)}
			{resetLink.isError && <ErrorMessage error={resetLink.error} />}
			{toggle.isError && <ErrorMessage error={toggle.error} />}
			{users.isPending && <Loading />}
			{users.isError && <ErrorMessage error={users.error} onRetry={() => void users.refetch()} />}
			{users.isSuccess && (
				<table>
					<thead>
						<tr>
							<th scope="col">{t("fields.username")}</th>
							<th scope="col">{t("admin.users.created")}</th>
							<th scope="col">{t("admin.users.lastSignIn")}</th>
							<th scope="col">{t("admin.users.statusHeader")}</th>
							<th scope="col">{t("admin.users.actions")}</th>
						</tr>
					</thead>
					<tbody>
						{users.data.map((user) => (
							<tr key={user.id}>
								<td>{user.username}</td>
								<td>{date(user.createdAt)}</td>
								<td>{date(user.lastSignInAt)}</td>
								<td>{status(user)}</td>
								<td>
									{!user.isAdmin && (
										<Button onPress={() => toggle.mutate(user)} isPending={toggle.isPending}>
											{user.disabledAt === null
												? t("admin.users.disable", { username: user.username })
												: t("admin.users.enable", { username: user.username })}
										</Button>
									)}{" "}
									<Button onPress={() => resetLink.mutate(user)} isPending={resetLink.isPending}>
										{t("admin.users.resetLink", { username: user.username })}
									</Button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</>
	);
}
