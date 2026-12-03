import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { sectionAnchor } from "../lib/markdown.tsx";
import { searchQuery } from "../lib/pages.ts";

/** The search header on every wiki page (E5.2): searches the current campaign. */
export function WikiSearchBar({
	campaignId,
	initial = "",
}: {
	campaignId: string;
	initial?: string;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const [query, setQuery] = useState(initial);
	return (
		<Form
			role="search"
			aria-label={t("search.label")}
			className="toolbar"
			onSubmit={(event) => {
				event.preventDefault();
				if (query.trim() === "") return;
				void navigate({
					to: "/campaigns/$campaignId/search",
					params: { campaignId },
					search: { q: query },
				});
			}}
		>
			<TextInput label={t("search.label")} value={query} onChange={setQuery} type="search" />
			<Button type="submit">{t("search.submit")}</Button>
		</Form>
	);
}

/** Search results (E5.10): only what the viewer can read, decided by the server. */
export function WikiSearch() {
	const { t } = useTranslation();
	const { campaignId } = useParams({ strict: false }) as { campaignId: string };
	const { q = "" } = useSearch({ strict: false }) as { q?: string };
	const results = useQuery(searchQuery(campaignId, q));
	return (
		<>
			<WikiSearchBar key={q} campaignId={campaignId} initial={q} />
			<h1>{t("search.title", { query: q })}</h1>
			{results.isPending && q.trim() !== "" && <Loading />}
			{results.isError && (
				<ErrorMessage error={results.error} onRetry={() => void results.refetch()} />
			)}
			{results.isSuccess && results.data.length === 0 && <p>{t("search.none")}</p>}
			{results.isSuccess && results.data.length > 0 && (
				<ul aria-label={t("search.results")}>
					{results.data.map((hit) => (
						<li key={`${hit.pageId}:${hit.sectionId ?? ""}`}>
							<Link
								to="/campaigns/$campaignId/pages/$pageId"
								params={{ campaignId: hit.campaignId, pageId: hit.pageId }}
								{...(hit.sectionTitle === null ? {} : { hash: sectionAnchor(hit.sectionTitle) })}
							>
								{hit.sectionTitle === null
									? hit.pageTitle
									: t("search.inSection", {
											page: hit.pageTitle,
											section: hit.sectionTitle || t("page.untitledSection"),
										})}
							</Link>
							<p className="muted">{hit.snippet}</p>
						</li>
					))}
				</ul>
			)}
		</>
	);
}
