import type { AdminPage } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLogger } from "../../app/logger-context.tsx";
import { ConfirmButton } from "../../components/ConfirmButton.tsx";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import { Loading } from "../../components/Loading.tsx";
import { adminPagesQuery, adminRemoveCampaign } from "../../lib/pages.ts";

/** Pages by title with their campaigns, and detaching a campaign (E1.8); never content. */
export function AdminPages() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const pages = useQuery(adminPagesQuery);
	const remove = useMutation({
		mutationFn: ({ page, campaignId }: { page: AdminPage; campaignId: string }) =>
			adminRemoveCampaign(
				page.id,
				campaignId,
				logger.action("admin.page_campaign_remove_confirmed", { pageId: page.id, campaignId }),
			),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: adminPagesQuery.queryKey }),
	});

	return (
		<>
			<h1>{t("admin.pages.title")}</h1>
			<p>{t("admin.pages.intro")}</p>
			{pages.isPending && <Loading />}
			{pages.isError && <ErrorMessage error={pages.error} onRetry={() => void pages.refetch()} />}
			{remove.isError && <ErrorMessage error={remove.error} />}
			{pages.isSuccess && pages.data.length === 0 && <p>{t("admin.pages.none")}</p>}
			{pages.isSuccess && pages.data.length > 0 && (
				<ul>
					{pages.data.map((page) => (
						<li key={page.id}>
							{page.title}
							<ul aria-label={t("admin.pages.campaignsOf", { title: page.title })}>
								{page.campaigns.map((campaign) => (
									<li key={campaign.id}>
										{campaign.name}{" "}
										{page.campaigns.length > 1 && (
											<ConfirmButton
												title={t("admin.pages.removeTitle", {
													campaign: campaign.name,
													title: page.title,
												})}
												body={t("admin.pages.removeBody", { campaign: campaign.name })}
												confirmLabel={t("admin.pages.remove")}
												onConfirm={() => remove.mutate({ page, campaignId: campaign.id })}
												isPending={remove.isPending}
											>
												{t("admin.pages.removeFrom", {
													campaign: campaign.name,
													title: page.title,
												})}
											</ConfirmButton>
										)}
									</li>
								))}
							</ul>
						</li>
					))}
				</ul>
			)}
		</>
	);
}
