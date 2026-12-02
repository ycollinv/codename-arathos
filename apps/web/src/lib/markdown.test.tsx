import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, test } from "vitest";
import { newPagePath, pagePath, renderMarkdown, sectionAnchor } from "./markdown.tsx";

const Link = ({ missing, ...props }: ComponentProps<"a"> & { missing: boolean }) => (
	<a {...props} data-missing={missing ? "yes" : "no"} />
);
const show = (markdown: string, links = {}) =>
	render(<div>{renderMarkdown(markdown, { campaignId: "c1", links, Link })}</div>).container;

describe("rendering Markdown (E5.5)", () => {
	test("CommonMark with tables, task lists and strikethrough", () => {
		const html = show(
			"# Title\n\n*it* **bold** ~~gone~~\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n- [ ] todo",
		).innerHTML;
		expect(html).toContain("<h1>Title</h1>");
		expect(html).toContain("<em>it</em>");
		expect(html).toContain("<del>gone</del>");
		expect(html).toContain("<table>");
		expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
	});

	test("raw HTML and script links are dropped", () => {
		const html = show(
			'<script>alert(1)</script><b onclick="x">hi</b> [x](javascript:alert(1))',
		).innerHTML;
		expect(html).not.toContain("<script");
		expect(html).not.toContain("onclick");
		expect(html).not.toContain("javascript:");
	});
});

describe("wiki links (E5.8)", () => {
	test("readable targets link to their page, sections to their anchor", () => {
		show("Go to [[Black Tower]] and [[black tower#The Gate]].", {
			"black tower": { pageId: "p9", campaignId: "c2" },
		});
		const links = screen.getAllByRole("link");
		expect(links.map((a) => a.getAttribute("href"))).toEqual([
			pagePath("c2", "p9"),
			pagePath("c2", "p9", "The Gate"),
		]);
		expect(links[1]?.textContent).toBe("black tower › The Gate");
		expect(links[0]?.getAttribute("data-missing")).toBe("no");
		expect(sectionAnchor("The Gate")).toBe("section-the-gate");
	});

	test("missing and unreadable pages look the same: an offer to create them", () => {
		show("[[Nowhere]] and `[[In code]]`");
		const link = screen.getByRole("link");
		expect(link.getAttribute("href")).toBe(newPagePath("c1", "Nowhere"));
		expect(link.getAttribute("data-missing")).toBe("yes");
		expect(screen.getByText("[[In code]]")).toBeTruthy();
	});
});
