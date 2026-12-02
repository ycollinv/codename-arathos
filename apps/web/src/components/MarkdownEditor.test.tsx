import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { MarkdownEditor, wikiLinkCompletions } from "./MarkdownEditor.tsx";

describe("the Markdown editor", () => {
	test("is labelled, shows its text and reports changes", async () => {
		const onChange = vi.fn();
		const { container } = render(
			<MarkdownEditor label="Markdown" value="Hello" onChange={onChange} pageTitles={[]} />,
		);
		await waitFor(() => expect(container.querySelector(".cm-content")).not.toBeNull());
		const content = container.querySelector(".cm-content") as HTMLElement;
		expect(content.textContent).toBe("Hello");
		expect(content.getAttribute("aria-labelledby")).toBe(screen.getByText("Markdown").id);
		const view = EditorView.findFromDOM(content);
		view?.dispatch({ changes: { from: 5, insert: " world" } });
		expect(onChange).toHaveBeenCalledWith("Hello world");
	});

	test("offers readable page titles after [[", () => {
		const source = wikiLinkCompletions(() => ["Black Tower", "Mill"]);
		const at = (doc: string) =>
			source(new CompletionContext(EditorState.create({ doc }), doc.length, true));
		const result = at("See [[Bl");
		expect(result?.from).toBe(6);
		expect(result?.options.map((o) => [o.label, o.apply])).toEqual([
			["Black Tower", "Black Tower]]"],
			["Mill", "Mill]]"],
		]);
		expect(at("No link here")).toBeNull();
	});
});
