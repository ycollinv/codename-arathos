import type { HiddenInfo, PageView, SectionView } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLiveCampaign } from "../app/live.ts";
import { useLogger } from "../app/logger-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { ApiError } from "../lib/api.ts";
import { campaignsQuery } from "../lib/campaigns.ts";
import {
	addToCampaign,
	campaignChoicesQuery,
	moveHome,
	pageQuery,
	type ResourceRef,
	setVisibility,
	share,
	shareCandidatesQuery,
	unshare,
} from "../lib/pages.ts";
import { NotFound } from "./NotFound.tsx";

/**
 * A wiki page as this viewer may read it (E5.1, E6). The campaign in the address is the
 * current campaign (ADR 0020). Section editing arrives with E5.4.
 */
export function Page() {
	const { campaignId, pageId } = useParams({ strict: false }) as {
		campaignId: string;
		pageId: string;
	};
	const page = useQuery(pageQuery(campaignId, pageId));
	// Losing access (hidden, unshared, removed) turns the page into the 404 page at once.
	const revoked = useLiveCampaign(campaignId);

	if (revoked) return <NotFound />;
	if (page.error instanceof ApiError && page.error.code === "common.not_found") return <NotFound />;
	if (page.isPending) return <Loading />;
	if (page.isError) return <ErrorMessage error={page.error} onRetry={() => void page.refetch()} />;
	return <PageBody campaignId={campaignId} page={page.data} />;
}

function PageBody({ campaignId, page }: { campaignId: string; page: PageView }) {
	const { t } = useTranslation();
	const header = page.sections.find((s) => s.kind === "header");
	const sections = page.sections.filter((s) => s.kind === "section");
	const ref: ResourceRef = { campaignId, kind: "pages", id: page.id };
	return (
		<article>
			<h1>{page.title}</h1>
			<HiddenMark hidden={page.hidden} />
			<p>{t("page.campaigns", { names: page.campaigns.map((c) => c.name).join(", ") })}</p>
			<ResourceControls
				resource={ref}
				label={page.title}
				hidden={page.hidden}
				manage={page.rights.manage}
				moveHome={page.rights.moveHome}
				shares={page.shares}
				homeChoices={page.campaigns}
			/>
			{page.rights.addToCampaign && <AddToCampaign campaignId={campaignId} pageId={page.id} />}
			{header !== undefined && header.markdown !== "" && <p>{header.markdown}</p>}
			{sections.length === 0 && <p>{t("page.noSections")}</p>}
			{sections.map((section) => (
				<Section key={section.id} campaignId={campaignId} section={section} page={page} />
			))}
		</article>
	);
}

function Section({
	campaignId,
	section,
	page,
}: {
	campaignId: string;
	section: SectionView;
	page: PageView;
}) {
	const { t } = useTranslation();
	const title = section.title === "" ? t("page.untitledSection") : section.title;
	return (
		<section aria-label={title}>
			<h2>{title}</h2>
			<HiddenMark hidden={section.hidden} />
			<ResourceControls
				resource={{ campaignId, kind: "sections", id: section.id }}
				label={title}
				hidden={section.hidden}
				manage={section.rights.manage}
				moveHome={section.rights.moveHome}
				shares={section.shares}
				homeChoices={page.campaigns}
			/>
			<p>{section.markdown}</p>
		</section>
	);
}

/** The hidden indicator (E6.4): home campaign for readers, owner for DMs. */
function HiddenMark({ hidden }: { hidden: HiddenInfo | null }) {
	const { t } = useTranslation();
	if (hidden === null) return null;
	let detail: string;
	if (hidden.owner !== undefined) {
		detail = t("page.hiddenForDm", {
			owner: hidden.owner.username,
			campaign: hidden.homeCampaign.name,
		});
	} else if (hidden.mine) {
		detail = t("page.hiddenMine", { campaign: hidden.homeCampaign.name });
	} else {
		detail = t("page.hiddenShared", { campaign: hidden.homeCampaign.name });
	}
	return (
		<p>
			<strong>{t("page.hidden")}</strong> {detail}
		</p>
	);
}

interface ControlsProps {
	resource: ResourceRef;
	/** Names the page or section in button labels. */
	label: string;
	hidden: HiddenInfo | null;
	manage: boolean;
	moveHome: boolean;
	shares: { userId: string; username: string }[] | undefined;
	homeChoices: { id: string; name: string }[];
}

/** Hide, reveal, share and move home (E6.1–E6.3, E5.13), for those allowed to. */
function ResourceControls({
	resource,
	label,
	hidden,
	manage,
	moveHome: canMove,
	shares,
	homeChoices,
}: ControlsProps) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const myCampaigns = useQuery({ ...campaignsQuery, enabled: canMove });
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["campaigns", resource.campaignId] });
	const meta = { kind: resource.kind, resourceId: resource.id };

	const visibility = useMutation({
		mutationFn: () =>
			setVisibility(
				resource,
				hidden === null ? "hidden" : "revealed",
				logger.action(hidden === null ? "wiki.hide_pressed" : "wiki.reveal_pressed", meta),
			),
		onSettled: () => void refresh(),
	});
	const home = useMutation({
		mutationFn: (campaignId: string) =>
			moveHome(resource, campaignId, logger.action("wiki.move_home_pressed", meta)),
		onSettled: () => void refresh(),
	});

	if (!manage && !canMove) return null;
	const mine = new Set((myCampaigns.data ?? []).map((c) => c.id));
	const targets = homeChoices.filter((c) => mine.has(c.id) && c.id !== hidden?.homeCampaign.id);
	return (
		<div>
			{manage && (
				<Button onPress={() => visibility.mutate()} isPending={visibility.isPending}>
					{hidden === null ? t("page.hide", { name: label }) : t("page.reveal", { name: label })}
				</Button>
			)}
			{visibility.isError && <ErrorMessage error={visibility.error} />}
			{manage && hidden !== null && shares !== undefined && (
				<ShareList resource={resource} label={label} shares={shares} />
			)}
			{canMove &&
				targets.map((campaign) => (
					<Button
						key={campaign.id}
						onPress={() => home.mutate(campaign.id)}
						isPending={home.isPending}
					>
						{t("page.moveHome", { name: label, campaign: campaign.name })}
					</Button>
				))}
			{home.isError && <ErrorMessage error={home.error} />}
		</div>
	);
}

function ShareList({
	resource,
	label,
	shares,
}: {
	resource: ResourceRef;
	label: string;
	shares: { userId: string; username: string }[];
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const candidates = useQuery({ ...shareCandidatesQuery(resource), enabled: open });
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["campaigns", resource.campaignId] });
	const meta = { kind: resource.kind, resourceId: resource.id };
	const add = useMutation({
		mutationFn: (userId: string) =>
			share(
				resource,
				userId,
				logger.action("wiki.share_pressed", { ...meta, targetUserId: userId }),
			),
		onSettled: () => void refresh(),
	});
	const remove = useMutation({
		mutationFn: (userId: string) =>
			unshare(
				resource,
				userId,
				logger.action("wiki.unshare_pressed", { ...meta, targetUserId: userId }),
			),
		onSettled: () => void refresh(),
	});
	const shared = new Set(shares.map((s) => s.userId));

	return (
		<section aria-label={t("page.shareList", { name: label })}>
			<h3>{t("page.shareList", { name: label })}</h3>
			{shares.length === 0 ? (
				<p>{t("page.sharedWithNobody")}</p>
			) : (
				<ul>
					{shares.map((person) => (
						<li key={person.userId}>
							{person.username}{" "}
							<Button onPress={() => remove.mutate(person.userId)} isPending={remove.isPending}>
								{t("page.unshare", { username: person.username })}
							</Button>
						</li>
					))}
				</ul>
			)}
			{!open && <Button onPress={() => setOpen(true)}>{t("page.shareWithSomeone")}</Button>}
			{open && candidates.isPending && <Loading />}
			{open && candidates.isError && <ErrorMessage error={candidates.error} />}
			{open && candidates.isSuccess && (
				<ul aria-label={t("page.shareCandidates")}>
					{candidates.data
						.filter((person) => !shared.has(person.userId))
						.map((person) => (
							<li key={person.userId}>
								<Button onPress={() => add.mutate(person.userId)} isPending={add.isPending}>
									{t("page.shareWith", { username: person.username })}
								</Button>
							</li>
						))}
				</ul>
			)}
			{(add.isError || remove.isError) && <ErrorMessage error={add.error ?? remove.error} />}
		</section>
	);
}

/** Adds the page to another campaign after a confirmation (E5.12). */
function AddToCampaign({ campaignId, pageId }: { campaignId: string; pageId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const choices = useQuery({ ...campaignChoicesQuery(campaignId, pageId), enabled: open });
	const add = useMutation({
		mutationFn: (target: string) =>
			addToCampaign(
				campaignId,
				pageId,
				target,
				logger.action("wiki.add_to_campaign_confirmed", { pageId, targetCampaignId: target }),
			),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] }),
	});
	return (
		<section aria-label={t("page.addToCampaign")}>
			{!open && <Button onPress={() => setOpen(true)}>{t("page.addToCampaign")}</Button>}
			{open && choices.isPending && <Loading />}
			{open && choices.isError && <ErrorMessage error={choices.error} />}
			{open && choices.isSuccess && choices.data.length === 0 && (
				<p>{t("page.noOtherCampaigns")}</p>
			)}
			{open && choices.isSuccess && choices.data.length > 0 && (
				<ul aria-label={t("page.addToCampaign")}>
					{choices.data.map((campaign) => (
						<li key={campaign.id}>
							<ConfirmButton
								title={t("page.addTitle", { campaign: campaign.name })}
								body={t("page.addBody", { campaign: campaign.name })}
								confirmLabel={t("page.addConfirm")}
								onConfirm={() => add.mutate(campaign.id)}
								isPending={add.isPending}
							>
								{t("page.addTo", { campaign: campaign.name })}
							</ConfirmButton>
						</li>
					))}
				</ul>
			)}
			{add.isError && <ErrorMessage error={add.error} />}
		</section>
	);
}
