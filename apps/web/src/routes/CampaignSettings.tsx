import {
	CAMPAIGN_NAME_MAX,
	type CampaignSettings as Settings,
	type Visibility,
} from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { Button, Form, Label, Radio, RadioGroup } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLiveCampaign } from "../app/live.ts";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { ApiError } from "../lib/api.ts";
import { campaignSettingsQuery, campaignsQuery, updateCampaignSettings } from "../lib/campaigns.ts";
import { NotFound } from "./NotFound.tsx";

/** Campaign settings, for its DMs only (story E3.2); everyone else gets the 404 page. */
export function CampaignSettings() {
	const { campaignId } = useParams({ strict: false }) as { campaignId: string };
	const settings = useQuery(campaignSettingsQuery(campaignId));
	// Losing access, or the DM role, turns this page into the 404 page at once.
	const revoked = useLiveCampaign(campaignId);

	if (revoked) return <NotFound />;
	if (settings.error instanceof ApiError && settings.error.code === "common.not_found")
		return <NotFound />;
	if (settings.isPending) return <Loading />;
	if (settings.isError)
		return <ErrorMessage error={settings.error} onRetry={() => void settings.refetch()} />;
	return <SettingsForm campaignId={campaignId} initial={settings.data} />;
}

function SettingsForm({ campaignId, initial }: { campaignId: string; initial: Settings }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [name, setName] = useState(initial.name);
	const [visibility, setVisibility] = useState<Visibility>(initial.newPageVisibility);

	const save = useMutation({
		mutationFn: () =>
			updateCampaignSettings(
				campaignId,
				{ name, newPageVisibility: visibility },
				logger.action("campaign.settings_submitted", { campaignId }),
			),
		onSuccess: (saved) => {
			queryClient.setQueryData(campaignSettingsQuery(campaignId).queryKey, saved);
			void queryClient.invalidateQueries({ queryKey: campaignsQuery.queryKey, exact: true });
		},
	});

	return (
		<>
			<h1>{t("campaignSettings.title", { name: initial.name })}</h1>
			<Form
				onSubmit={(event) => {
					event.preventDefault();
					save.mutate();
				}}
			>
				<TextInput
					label={t("fields.campaignName")}
					value={name}
					onChange={setName}
					maxLength={CAMPAIGN_NAME_MAX}
					validate={(value) => (value.trim() === "" ? t("validation.required") : undefined)}
				/>
				<RadioGroup value={visibility} onChange={(value) => setVisibility(value as Visibility)}>
					<Label>{t("campaignSettings.newPages")}</Label>
					<Radio value="revealed">{t("campaignSettings.revealed")}</Radio>
					<Radio value="hidden">{t("campaignSettings.hidden")}</Radio>
				</RadioGroup>
				{save.isError && <ErrorMessage error={save.error} />}
				{save.isSuccess && <p role="status">{t("campaignSettings.saved")}</p>}
				<Button type="submit" isPending={save.isPending}>
					{t("campaignSettings.save")}
				</Button>
			</Form>
		</>
	);
}
