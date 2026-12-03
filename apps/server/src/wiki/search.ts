import type { SearchResult } from "@arathos/shared";
import type { Db } from "../db/client.ts";

const SNIPPET_CHARS = 160;
const RESULT_LIMIT = 50;

interface IndexRow {
	kind: "page" | "section";
	resource_id: string;
	page_id: string;
	body: string;
}

/**
 * The full-text index (E5.10): one row per page (title, tags, metadata values) and per
 * section (title and Markdown). It holds content, so nothing reads it except `search`,
 * whose hits are filtered by the visibility rules before anything leaves (ADR 0025).
 */
export class SearchIndex {
	constructor(private readonly db: Db) {}

	putPage(pageId: string, text: string): void {
		this.put("page", pageId, pageId, text);
	}

	putSection(sectionId: string, pageId: string, text: string): void {
		this.put("section", sectionId, pageId, text);
	}

	removeSection(sectionId: string): void {
		this.db.$client.run("DELETE FROM search_index WHERE kind = 'section' AND resource_id = ?", [
			sectionId,
		]);
	}

	removePage(pageId: string): void {
		this.db.$client.run("DELETE FROM search_index WHERE page_id = ?", [pageId]);
	}

	/**
	 * Rows matching every word of the query (as prefixes), best first. Callers must keep
	 * only rows the viewer can read.
	 */
	query(text: string): IndexRow[] {
		const match = toMatchExpression(text);
		if (match === undefined) return [];
		return this.db.$client
			.query<IndexRow, [string, number]>(
				"SELECT kind, resource_id, page_id, body FROM search_index WHERE search_index MATCH ? ORDER BY rank LIMIT ?",
			)
			.all(match, RESULT_LIMIT * 4);
	}

	private put(kind: "page" | "section", id: string, pageId: string, text: string): void {
		this.db.$client.run("DELETE FROM search_index WHERE kind = ? AND resource_id = ?", [kind, id]);
		this.db.$client.run(
			"INSERT INTO search_index (kind, resource_id, page_id, body) VALUES (?, ?, ?, ?)",
			[kind, id, pageId, text],
		);
	}
}

export const SEARCH_RESULT_LIMIT = RESULT_LIMIT;

/**
 * Words become quoted prefix terms, so user input can never be read as FTS5 syntax:
 * `black tow` → `"black"* "tow"*`.
 */
export function toMatchExpression(text: string): string | undefined {
	const words = text
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word !== "")
		.slice(0, 10);
	if (words.length === 0) return undefined;
	return words.map((word) => `"${word}"*`).join(" ");
}

/** A short excerpt around the first matching word, from text the viewer can read. */
export function snippetOf(body: string, query: string): string {
	const plain = body.replace(/\s+/g, " ").trim();
	const words = query
		.toLocaleLowerCase("en")
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word !== "");
	const lower = plain.toLocaleLowerCase("en");
	const at = Math.max(0, Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0)));
	const start = Number.isFinite(at) ? Math.max(0, at - 40) : 0;
	const excerpt = plain.slice(start, start + SNIPPET_CHARS);
	return `${start > 0 ? "…" : ""}${excerpt}${start + SNIPPET_CHARS < plain.length ? "…" : ""}`;
}

export type { SearchResult };
