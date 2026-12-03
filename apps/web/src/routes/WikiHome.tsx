import type { PageSummary } from "@arathos/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
	Button,
	Label,
	ListBox,
	ListBoxItem,
	Popover,
	Radio,
	RadioGroup,
	Select,
	SelectValue,
} from "react-aria-components";
import { useTranslation } from "react-i18next";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { campaignsQuery } from "../lib/campaigns.ts";
import { pagesQuery } from "../lib/pages.ts";
import { CreatePageForm } from "./Campaign.tsx";
import { WikiSearchBar } from "./WikiSearch.tsx";

const CURRENT_KEY = "arathos.wikiCampaign";
const RECENT = 5;
const ALL_TAGS = "";

function remembered(): string | null {
	try {
		return sessionStorage.getItem(CURRENT_KEY);
	} catch {
		return null;
	}
}

/**
 * The wiki's landing page (E5.2, ADR 0025): a current-campaign selector (campaigns I'm in),
 * the search bar, recently updated pages, then every page I can read, by tag and sorted.
 */
export function WikiHome() {
	const { t } = useTranslation();
	const campaigns = useQuery(campaignsQuery);
	const [chosen, setChosen] = useState<string | null>(remembered);
	if (campaigns.isPending) return <Loading />;
	if (campaigns.isError)
		return <ErrorMessage error={campaigns.error} onRetry={() => void campaigns.refetch()} />;
	if (campaigns.data.length === 0) {
		return (
			<>
				<h1>{t("wiki.title")}</h1>
				<p>{t("wiki.noCampaigns")}</p>
			</>
		);
	}
	const current = campaigns.data.find((c) => c.id === chosen) ?? campaigns.data[0];
	if (current === undefined) return null;
	const choose = (id: string) => {
		setChosen(id);
		try {
			sessionStorage.setItem(CURRENT_KEY, id);
		} catch {
			// Storage can be unavailable; the choice still holds for this view.
		}
	};
	return (
		<>
			<h1>{t("wiki.title")}</h1>
			<Select selectedKey={current.id} onSelectionChange={(key) => choose(String(key))}>
				<Label>{t("wiki.currentCampaign")}</Label>
				<Button>
					<SelectValue />
				</Button>
				<Popover>
					<ListBox items={campaigns.data}>
						{(campaign) => <ListBoxItem id={campaign.id}>{campaign.name}</ListBoxItem>}
					</ListBox>
				</Popover>
			</Select>
			<WikiSearchBar campaignId={current.id} />
			<CampaignPages key={current.id} campaignId={current.id} />
		</>
	);
}

function CampaignPages({ campaignId }: { campaignId: string }) {
	const { t, i18n } = useTranslation();
	const pages = useQuery(pagesQuery(campaignId));
	const [tag, setTag] = useState(ALL_TAGS);
	const [sort, setSort] = useState<"title" | "updated">("title");
	if (pages.isPending) return <Loading />;
	if (pages.isError)
		return <ErrorMessage error={pages.error} onRetry={() => void pages.refetch()} />;

	const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
	const byUpdate = (a: PageSummary, b: PageSummary) => b.updatedAt - a.updatedAt;
	const recent = [...pages.data].sort(byUpdate).slice(0, RECENT);
	const tags = [...new Set(pages.data.flatMap((p) => p.tags))].sort((a, b) =>
		a.localeCompare(b, i18n.language),
	);
	const shown = pages.data
		.filter((p) => tag === ALL_TAGS || p.tags.includes(tag))
		.sort(sort === "updated" ? byUpdate : () => 0);
	const item = (page: PageSummary) => (
		<li key={page.id}>
			<Link to="/campaigns/$campaignId/pages/$pageId" params={{ campaignId, pageId: page.id }}>
				{page.title}
			</Link>{" "}
			{page.hidden && <span className="badge badge-hidden">{t("page.hidden")}</span>}
			<span className="muted">{t("wiki.updated", { when: date.format(page.updatedAt) })}</span>
		</li>
	);

	return (
		<>
			{pages.data.length === 0 ? (
				<p>{t("campaign.noPages")}</p>
			) : (
				<>
					<section aria-labelledby="recent-heading" className="card">
						<h2 id="recent-heading">{t("wiki.recent")}</h2>
						<ul aria-label={t("wiki.recent")}>{recent.map(item)}</ul>
					</section>
					<section aria-labelledby="all-heading" className="card">
						<h2 id="all-heading">{t("wiki.allPages")}</h2>
						<div className="toolbar">
							{tags.length > 0 && (
								<Select selectedKey={tag} onSelectionChange={(key) => setTag(String(key))}>
									<Label>{t("wiki.tag")}</Label>
									<Button>
										<SelectValue />
									</Button>
									<Popover>
										<ListBox>
											<ListBoxItem id={ALL_TAGS}>{t("wiki.allTags")}</ListBoxItem>
											{tags.map((name) => (
												<ListBoxItem key={name} id={name}>
													{name}
												</ListBoxItem>
											))}
										</ListBox>
									</Popover>
								</Select>
							)}
							<RadioGroup value={sort} onChange={(value) => setSort(value as "title" | "updated")}>
								<Label>{t("wiki.sort")}</Label>
								<Radio value="title">{t("wiki.byTitle")}</Radio>
								<Radio value="updated">{t("wiki.byUpdate")}</Radio>
							</RadioGroup>
						</div>
						<ul aria-label={t("wiki.allPages")}>{shown.map(item)}</ul>
					</section>
				</>
			)}
			<section aria-labelledby="new-page-heading" className="card">
				<h2 id="new-page-heading">{t("wiki.newPage")}</h2>
				<CreatePageForm campaignId={campaignId} />
			</section>
		</>
	);
}
