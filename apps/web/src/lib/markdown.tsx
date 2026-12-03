import { type LinkTargets, sectionSlug, titleKeyOf, WIKI_LINK_PATTERN } from "@arathos/shared";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import type { Image, Link, PhrasingContent, Root, Text } from "mdast";
import type { ComponentProps, ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";

/** Where a missing (or unreadable) page link leads: an offer to create it (ADR 0021). */
export const newPagePath = (campaignId: string, title: string) =>
	`/campaigns/${encodeURIComponent(campaignId)}/new-page?title=${encodeURIComponent(title)}`;

export const pagePath = (campaignId: string, pageId: string, section?: string) =>
	`/campaigns/${encodeURIComponent(campaignId)}/pages/${encodeURIComponent(pageId)}${
		section === undefined ? "" : `#${sectionAnchor(section)}`
	}`;

/** Sections are anchored by their title, so `[[Page#Section]]` can jump to them. */
export const sectionAnchor = (title: string) => `section-${sectionSlug(title)}`;

export interface RenderOptions {
	/** The current campaign: missing pages are created there. */
	campaignId: string;
	/** Readable link targets by title key; anything else renders as "not created yet". */
	links: LinkTargets;
	/** Renders links inside the app (client-side navigation) and marks missing ones. */
	Link: (props: ComponentProps<"a"> & { missing: boolean }) => ReactNode;
	/** Where `![[name]]` images of this page load from; without it they stay as text. */
	imageUrl?: (name: string) => string;
}

/** Turns `[[Title]]` and `[[Title#Section]]` in text into links (never inside code). */
function remarkWikiLinks(options: RenderOptions) {
	return (tree: Root) => {
		visit(tree, "text", (node: Text, index, parent) => {
			if (parent === undefined || index === undefined) return;
			const parts: PhrasingContent[] = [];
			let last = 0;
			for (const match of node.value.matchAll(WIKI_LINK_PATTERN)) {
				const title = (match[1] ?? "").trim();
				if (title === "") continue;
				const section = match[2]?.trim() || undefined;
				const matchStart = match.index ?? 0;
				const embed = node.value[matchStart - 1] === "!" && options.imageUrl !== undefined;
				// An embed's "!" belongs to it, not to the text before.
				const start = embed ? matchStart - 1 : matchStart;
				if (start > last) parts.push({ type: "text", value: node.value.slice(last, start) });
				if (embed && options.imageUrl !== undefined) {
					const image: Image = { type: "image", url: options.imageUrl(title), alt: title };
					parts.push(image);
					last = matchStart + match[0].length;
					continue;
				}
				const target = options.links[titleKeyOf(title)];
				const link: Link = {
					type: "link",
					url:
						target === undefined
							? newPagePath(options.campaignId, title)
							: pagePath(target.campaignId, target.pageId, section),
					children: [
						{ type: "text", value: section === undefined ? title : `${title} › ${section}` },
					],
				};
				parts.push(link);
				last = matchStart + match[0].length;
			}
			if (parts.length === 0) return;
			if (last < node.value.length) parts.push({ type: "text", value: node.value.slice(last) });
			parent.children.splice(index, 1, ...parts);
			return [SKIP, index + parts.length];
		});
	};
}

/**
 * Renders a section's Markdown (E5.5): CommonMark with GitHub tables, task lists and
 * strikethrough, plus wiki links. Raw HTML is dropped and the result is sanitised.
 */
export function renderMarkdown(markdown: string, options: RenderOptions): ReactNode {
	const processor = unified()
		.use(remarkParse)
		.use(remarkGfm)
		.use(remarkWikiLinks, options)
		.use(remarkRehype)
		.use(rehypeSanitize);
	const tree = processor.runSync(processor.parse(markdown));
	return toJsxRuntime(tree, {
		Fragment,
		jsx,
		jsxs,
		components: {
			a: (props: ComponentProps<"a">) => {
				const href = props.href ?? "";
				return options.Link({ ...props, missing: href.includes("/new-page?") });
			},
		},
	});
}
