import type { WidgetType } from "@arathos/shared";
import { partyViewSchema } from "@arathos/widget-party";
import { roomCodeDisplayViewSchema } from "@arathos/widget-room-code";
import { wikiDisplayViewSchema } from "@arathos/widget-wiki";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { renderMarkdown } from "../lib/markdown.tsx";
import { widgetName } from "../lib/widget-name.ts";
import { parseCombat } from "./CombatControls.tsx";
import { PartyEntry } from "./PartyEntry.tsx";

const enc = encodeURIComponent;
/** Images on the display view load through the room code and the widget (ADR 0029). */
export const displayImageUrl = (code: string, widgetId: string, name: string) =>
	`/api/display/images/${enc(code)}/${enc(widgetId)}/${enc(name)}`;

/** Nobody clicks on the display view: links are plain words. */
function PlainLink({ children }: { children?: ReactNode }) {
	return <span>{children}</span>;
}

/** A widget's render view on the display view (E9). */
export function DisplayWidget({
	code,
	widget,
}: {
	code: string;
	widget: { id: string; type: WidgetType; number: number; view?: unknown };
}) {
	const { t } = useTranslation();
	if (widget.type === "room-code") {
		const view = roomCodeDisplayViewSchema.safeParse(widget.view);
		const room = view.success ? view.data.code : null;
		if (room === null) return null;
		return (
			<div className="display-room-code">
				<p className="room-code">{room}</p>
				<p>{t("roomCode.joinAt", { link: `${window.location.origin}/join/${room}` })}</p>
			</div>
		);
	}
	if (widget.type === "wiki") {
		const view = wikiDisplayViewSchema.safeParse(widget.view);
		const section = view.success ? view.data.section : null;
		if (section === null) return <p className="muted">{t("wikiWidget.empty")}</p>;
		return (
			<article className="display-wiki">
				<header className="page-summary">
					{section.thumbnail !== null && (
						<img
							className="thumbnail"
							src={displayImageUrl(code, widget.id, section.thumbnail)}
							alt=""
						/>
					)}
					<div>
						<h2>{section.pageTitle}</h2>
						{section.title !== "" && <h3>{section.title}</h3>}
					</div>
				</header>
				{renderMarkdown(section.markdown, {
					campaignId: "",
					links: {},
					Link: PlainLink,
					imageUrl: (name) => displayImageUrl(code, widget.id, name),
				})}
			</article>
		);
	}
	if (widget.type === "party") {
		const view = partyViewSchema.safeParse(widget.view);
		const entries = view.success ? view.data.entries : [];
		if (entries.length === 0) return <p className="muted">{t("party.empty")}</p>;
		return (
			<ul className="party-entries">
				{entries.map((entry) => (
					<li key={entry.id}>
						<PartyEntry
							entry={entry}
							imageUrl={displayImageUrl(code, widget.id, entry.id)}
							field={(field) => entry[field]}
						/>
					</li>
				))}
			</ul>
		);
	}
	if (widget.type === "combat-tracker") {
		const view = parseCombat(widget.view);
		if (view.entries.length === 0) return <p className="muted">{t("combat.empty")}</p>;
		return (
			<table className="combat-table">
				<tbody>
					{view.entries.map((entry) => (
						<tr key={entry.id} aria-current={view.current === entry.id ? "true" : undefined}>
							<td>{entry.name}</td>
							<td>{entry.value}</td>
						</tr>
					))}
				</tbody>
			</table>
		);
	}
	return <p className="muted">{widgetName(t, widget)}</p>;
}
