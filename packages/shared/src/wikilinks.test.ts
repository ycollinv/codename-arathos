import { describe, expect, test } from "bun:test";
import { extractWikiLinks, sectionSlug, titleKeyOf } from "./wikilinks.ts";

describe("wiki links", () => {
	test("finds page and section links, once each", () => {
		expect(
			extractWikiLinks(
				"See [[Black Tower]] and [[ black tower ]], then [[Mill#The Gate]]. [[Mill#The Gate]]",
			),
		).toEqual([{ title: "Black Tower" }, { title: "Mill", section: "The Gate" }]);
	});

	test("ignores code, empty and malformed links", () => {
		const md = [
			"```",
			"[[In fence]]",
			"```",
			"Inline `[[In code]]` and ``[[double]]``.",
			"[[ ]] [[a|b]] [[x\ny]] [[Real]]",
			"~~~md",
			"[[Unclosed fence]]",
		].join("\n");
		expect(extractWikiLinks(md)).toEqual([{ title: "Real" }]);
	});

	test("image embeds are not page links", () => {
		expect(extractWikiLinks("![[map.png]] and [[Map]]")).toEqual([{ title: "Map" }]);
	});

	test("an empty section part counts as a page link", () => {
		expect(extractWikiLinks("[[Page#]]")).toEqual([]);
		expect(extractWikiLinks("[[Page# ]]")).toEqual([{ title: "Page" }]);
	});

	test("keys and slugs", () => {
		expect(titleKeyOf("  The Mill ")).toBe("the mill");
		expect(sectionSlug("  The Gate: North!  ")).toBe("the-gate-north");
		expect(sectionSlug("Élan vital")).toBe("élan-vital");
	});
});
