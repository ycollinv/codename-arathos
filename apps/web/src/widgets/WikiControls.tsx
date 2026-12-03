import {
	WIKI_WIDGET_CLEAR,
	WIKI_WIDGET_PIN,
	WIKI_WIDGET_SEND,
	type WikiControlView,
	wikiControlViewSchema,
} from "@arathos/widget-wiki";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { useRealtime } from "../app/realtime-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { imageUrl, pageQuery, searchQuery } from "../lib/pages.ts";
import { formValues } from "../lib/validation.ts";
import { Markdown, ResourceControls } from "../routes/Page.tsx";

/**
 * The wiki widget's controls (E9.2, E9.3): what it shows (to those who can read it), pin
 * and clear for DMs, and finding a section to send, with hide, reveal and share on the way.
 */
export function WikiControls({
	campaignId,
	widgetId,
	version,
	view: raw,
	isDm,
}: {
	campaignId: string;
	widgetId: string;
	/** The widget's version as last fetched; resent commands check it (E10.3). */
	version?: number | undefined;
	view: unknown;
	isDm: boolean;
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const realtime = useRealtime();
	const queryClient = useQueryClient();
	const parsed = wikiControlViewSchema.safeParse(raw);
	const view: WikiControlView = parsed.success ? parsed.data : { current: null, pinned: false };
	const refresh = () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] });
	const ids = { campaignId, widgetId };
	const target = { ...ids, version };
	const pin = useMutation({
		mutationFn: (pinned: boolean) =>
			realtime.command(
				WIKI_WIDGET_PIN,
				{ ...target, pinned },
				logger.action("widget.wiki.pin_pressed", { ...ids, pinned }),
			),
		onSettled: refresh,
	});
	const clear = useMutation({
		mutationFn: () =>
			realtime.command(WIKI_WIDGET_CLEAR, target, logger.action("widget.wiki.clear_pressed", ids)),
		onSettled: refresh,
	});
	const error = pin.error ?? clear.error;
	const { current } = view;

	return (
		<div className="wiki-controls">
			{current === null ? (
				<p className="muted">{t("wikiWidget.nothing")}</p>
			) : (
				<div className="page-summary">
					{current.thumbnail !== null && (
						<img
							className="thumbnail"
							src={imageUrl(campaignId, current.pageId, current.thumbnail)}
							alt=""
						/>
					)}
					<p>
						{t("wikiWidget.showing", {
							page: current.pageTitle,
							section: current.sectionTitle,
						})}
					</p>
				</div>
			)}
			{view.pinned && <span className="badge">{t("wikiWidget.pinned")}</span>}
			{error !== null && <ErrorMessage error={error} />}
			{isDm && (
				<div className="toolbar">
					<Button onPress={() => pin.mutate(!view.pinned)} isPending={pin.isPending}>
						{view.pinned ? t("wikiWidget.unpin") : t("wikiWidget.pin")}
					</Button>
					<Button
						onPress={() => clear.mutate()}
						isPending={clear.isPending}
						isDisabled={current === null}
					>
						{t("wikiWidget.clear")}
					</Button>
				</div>
			)}
			{!isDm && view.pinned ? (
				<p className="muted">{t("wikiWidget.pinnedForPlayers")}</p>
			) : (
				<FindSection campaignId={campaignId} widgetId={widgetId} version={version} />
			)}
		</div>
	);
}

/** Search, then open a page to read its sections and send one (E9.2). */
function FindSection({
	campaignId,
	widgetId,
	version,
}: {
	campaignId: string;
	widgetId: string;
	version?: number | undefined;
}) {
	const { t } = useTranslation();
	const [query, setQuery] = useState("");
	const [pageId, setPageId] = useState<string>();
	const results = useQuery(searchQuery(campaignId, query));
	const pages = [...new Map((results.data ?? []).map((r) => [r.pageId, r.pageTitle]))];

	if (pageId !== undefined) {
		return (
			<PageSections
				campaignId={campaignId}
				widgetId={widgetId}
				version={version}
				pageId={pageId}
				onBack={() => setPageId(undefined)}
			/>
		);
	}
	return (
		<>
			<Form
				onSubmit={(event) => {
					event.preventDefault();
					setQuery(formValues(event.currentTarget, "q").q);
				}}
			>
				<TextInput name="q" label={t("wikiWidget.find")} defaultValue={query} />
				<Button type="submit">{t("wikiWidget.search")}</Button>
			</Form>
			{results.isError && <ErrorMessage error={results.error} />}
			{query !== "" && results.isSuccess && pages.length === 0 && (
				<p className="muted">{t("search.none")}</p>
			)}
			{pages.length > 0 && (
				<ul aria-label={t("wikiWidget.results")}>
					{pages.map(([id, title]) => (
						<li key={id}>
							<Button onPress={() => setPageId(id)}>{t("wikiWidget.open", { title })}</Button>
						</li>
					))}
				</ul>
			)}
		</>
	);
}

/** A page's sections the viewer can read, each with "show on display" and its controls (E9.3). */
function PageSections({
	campaignId,
	widgetId,
	version,
	pageId,
	onBack,
}: {
	campaignId: string;
	widgetId: string;
	version?: number | undefined;
	pageId: string;
	onBack: () => void;
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const realtime = useRealtime();
	const queryClient = useQueryClient();
	const page = useQuery(pageQuery(campaignId, pageId));
	const send = useMutation({
		mutationFn: (sectionId: string) =>
			realtime.command(
				WIKI_WIDGET_SEND,
				{ campaignId, widgetId, version, sectionId },
				logger.action("widget.wiki.send_pressed", { campaignId, widgetId, sectionId }),
			),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] }),
	});

	if (page.isPending) return <Loading />;
	if (page.isError) return <ErrorMessage error={page.error} onRetry={() => void page.refetch()} />;
	const view = page.data;
	return (
		<section aria-label={view.title}>
			<Button onPress={onBack}>{t("wikiWidget.back")}</Button>
			<h4>{view.title}</h4>
			<ResourceControls
				resource={{ campaignId, kind: "pages", id: view.id }}
				label={view.title}
				hidden={view.hidden}
				manage={view.rights.manage}
				moveHome={false}
				shares={view.shares}
				homeChoices={view.campaigns}
			/>
			{send.error !== null && <ErrorMessage error={send.error} />}
			{view.sections.length === 0 && <p className="muted">{t("page.noSections")}</p>}
			{view.sections.map((section) => {
				const title = section.kind === "header" ? view.title : section.title;
				return (
					<article key={section.id} aria-label={title} className="card">
						<h5>
							{title}
							{section.hidden !== null && (
								<span className="badge badge-hidden">{t("page.hidden")}</span>
							)}
						</h5>
						<Button
							data-variant="primary"
							onPress={() => send.mutate(section.id)}
							isPending={send.isPending && send.variables === section.id}
						>
							{t("wikiWidget.send", { title })}
						</Button>
						{section.kind !== "header" && (
							<ResourceControls
								resource={{ campaignId, kind: "sections", id: section.id }}
								label={title}
								hidden={section.hidden}
								manage={section.rights.manage}
								moveHome={false}
								shares={section.shares}
								homeChoices={view.campaigns}
							/>
						)}
						<Markdown
							markdown={section.markdown}
							links={section.links}
							campaignId={campaignId}
							pageId={view.id}
						/>
					</article>
				);
			})}
		</section>
	);
}
