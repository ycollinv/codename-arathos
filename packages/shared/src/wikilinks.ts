/**
 * Obsidian-style links (E5.8): `[[Page]]` and `[[Page#Section]]`. The server and the web
 * app read them the same way: links in code (fenced blocks and inline code) don't count.
 */

export interface WikiLink {
	/** The page title as written. */
	title: string;
	/** The section heading after `#`, if any. */
	section?: string;
}

/** `[[` title, optional `#section`, `]]`; no brackets, pipes or line breaks inside. */
export const WIKI_LINK_PATTERN = /\[\[([^[\]#|\n]+)(?:#([^[\]|\n]+))?\]\]/g;

/** Page titles compare ignoring case and surrounding spaces, like the title rule (ADR 0020). */
export const titleKeyOf = (title: string) => title.trim().toLocaleLowerCase("en");

/** A section's anchor: its title in lower case, words joined by hyphens. */
export function sectionSlug(title: string): string {
	return title
		.toLocaleLowerCase("en")
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word !== "")
		.join("-");
}

/** Blanks out code so that links inside it are ignored, keeping offsets intact. */
function withoutCode(markdown: string): string {
	const blank = (match: string) => match.replace(/[^\n]/g, " ");
	return markdown
		.replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm, blank)
		.replace(/(`+)[^`]*?\1/g, blank);
}

/** Every link in a section's Markdown, in order, without duplicates. */
export function extractWikiLinks(markdown: string): WikiLink[] {
	const seen = new Set<string>();
	const links: WikiLink[] = [];
	const text = withoutCode(markdown);
	for (const match of text.matchAll(WIKI_LINK_PATTERN)) {
		// `![[image.png]]` embeds an image; it isn't a link to a page.
		if (match.index !== undefined && text[match.index - 1] === "!") continue;
		const title = (match[1] ?? "").trim();
		const section = match[2]?.trim();
		if (title === "") continue;
		const key = `${titleKeyOf(title)}#${section ?? ""}`;
		if (seen.has(key)) continue;
		seen.add(key);
		links.push(section === undefined || section === "" ? { title } : { title, section });
	}
	return links;
}
