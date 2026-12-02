import { CAMPAIGN_NAME_MAX, healthResponseSchema } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLiveCampaignList } from "../app/live.ts";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { apiRequest } from "../lib/api.ts";
import { meQuery } from "../lib/auth.ts";
import { campaignsQuery, createCampaign } from "../lib/campaigns.ts";
import { formValues } from "../lib/validation.ts";

const healthQueryKey = ["health"] as const;

/** Home: my campaigns with my role (story E2.6), and creating one (story E3.1). */
export function Home() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const form = useRef<HTMLFormElement>(null);
	const me = useQuery(meQuery);
	const campaigns = useQuery(campaignsQuery);
	useLiveCampaignList(me.data?.id);
	const health = useQuery({
		queryKey: healthQueryKey,
		queryFn: () => apiRequest("/api/health", healthResponseSchema),
	});

	const create = useMutation({
		mutationFn: (name: string) => createCampaign(name, logger.action("campaign.create_submitted")),
		onSuccess: () => {
			form.current?.reset();
			void queryClient.invalidateQueries({ queryKey: campaignsQuery.queryKey });
		},
	});

	const retry = () => {
		const correlationId = logger.action("ui.retry", { target: "health" });
		void queryClient.fetchQuery({
			queryKey: healthQueryKey,
			queryFn: () => apiRequest("/api/health", healthResponseSchema, { correlationId }),
		});
	};

	return (
		<>
			<h1>{t("home.title")}</h1>
			{me.isSuccess && <p>{t("home.signedInAs", { username: me.data.username })}</p>}

			<h2>{t("home.campaigns")}</h2>
			{campaigns.isPending && <Loading />}
			{campaigns.isError && (
				<ErrorMessage error={campaigns.error} onRetry={() => void campaigns.refetch()} />
			)}
			{campaigns.isSuccess && campaigns.data.length === 0 && <p>{t("home.noCampaigns")}</p>}
			{campaigns.isSuccess && campaigns.data.length > 0 && (
				<ul>
					{campaigns.data.map((campaign) => (
						<li key={campaign.id}>
							<Link to="/campaigns/$campaignId" params={{ campaignId: campaign.id }}>
								{campaign.name}
							</Link>{" "}
							({t(`roles.${campaign.role}`)}){campaign.live && <> · {t("home.live")}</>}
							{campaign.role === "dm" && (
								<>
									{" "}
									<Link to="/campaigns/$campaignId/settings" params={{ campaignId: campaign.id }}>
										{t("home.settingsFor", { name: campaign.name })}
									</Link>
								</>
							)}
						</li>
					))}
				</ul>
			)}

			<h2>{t("home.newCampaign")}</h2>
			<Form
				ref={form}
				onSubmit={(event) => {
					event.preventDefault();
					create.mutate(formValues(event.currentTarget, "name").name);
				}}
			>
				<TextInput
					name="name"
					label={t("fields.campaignName")}
					maxLength={CAMPAIGN_NAME_MAX}
					validate={(value) => (value.trim() === "" ? t("validation.required") : undefined)}
				/>
				{create.isError && <ErrorMessage error={create.error} />}
				<Button type="submit" isPending={create.isPending}>
					{t("home.create")}
				</Button>
			</Form>

			{health.isPending && <Loading />}
			{health.isError && <ErrorMessage error={health.error} onRetry={retry} />}
			{health.isSuccess && <p>{t("home.serverVersion", { version: health.data.version })}</p>}
		</>
	);
}
