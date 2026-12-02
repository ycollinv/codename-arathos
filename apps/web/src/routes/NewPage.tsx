import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { createPage, pagesQuery } from "../lib/pages.ts";

/**
 * Where a link to a page that doesn't exist (or can't be read) leads: an offer to create
 * it in the current campaign (E5.8, ADR 0021).
 */
export function NewPage() {
	const { t } = useTranslation();
	const logger = useLogger();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { campaignId } = useParams({ strict: false }) as { campaignId: string };
	const { title } = useSearch({ strict: false }) as { title?: string };
	const name = (title ?? "").trim();
	const create = useMutation({
		mutationFn: () =>
			createPage(campaignId, name, logger.action("wiki.page_create_from_link", { campaignId })),
		onSuccess: (page) => {
			void queryClient.invalidateQueries({ queryKey: pagesQuery(campaignId).queryKey });
			void navigate({
				to: "/campaigns/$campaignId/pages/$pageId",
				params: { campaignId, pageId: page.id },
				replace: true,
			});
		},
	});
	return (
		<>
			<h1>{t("newPage.title", { title: name })}</h1>
			<p>{t("newPage.body")}</p>
			{create.isError && <ErrorMessage error={create.error} />}
			<Button onPress={() => create.mutate()} isPending={create.isPending} isDisabled={name === ""}>
				{t("newPage.create")}
			</Button>
		</>
	);
}
