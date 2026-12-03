import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * CodeMirror and its Markdown mode (which brings HTML, CSS and JavaScript modes for code
 * blocks) are loaded only when someone opens an editor, so readers never download them.
 */
const loadCodeMirror = () =>
	Promise.all([
		import("@codemirror/autocomplete"),
		import("@codemirror/lang-markdown"),
		import("@codemirror/state"),
		import("@codemirror/view"),
		import("codemirror"),
	]);

interface MarkdownEditorProps {
	label: string;
	value: string;
	onChange: (value: string) => void;
	/** Page titles to offer after `[[` (pages the viewer can read). */
	pageTitles: readonly string[];
	/** Text to insert at the cursor (such as `![[map.png]]`); a new `n` inserts again. */
	insert?: { text: string; n: number } | undefined;
}

/** Offers page titles after `[[` (E5.8). */
export function wikiLinkCompletions(titles: () => readonly string[]) {
	return (context: CompletionContext): CompletionResult | null => {
		const before = context.matchBefore(/\[\[[^[\]\n#|]*/);
		if (before === null) return null;
		return {
			from: before.from + 2,
			options: titles().map((title) => ({ label: title, apply: `${title}]]` })),
			validFor: /^[^[\]\n#|]*$/,
		};
	};
}

/**
 * The section editor (E5.5): CodeMirror 6 with Markdown highlighting. The rendered preview
 * sits beside it (ADR 0021). Unstyled until the Figma pass.
 */
export function MarkdownEditor({
	label,
	value,
	onChange,
	pageTitles,
	insert,
}: MarkdownEditorProps) {
	const { t } = useTranslation();
	const labelId = useId();
	const [ready, setReady] = useState(false);
	const host = useRef<HTMLDivElement>(null);
	const view = useRef<EditorView | null>(null);
	const latest = useRef({ onChange, pageTitles });
	latest.current = { onChange, pageTitles };

	// The editor owns its text once created; `value` seeds it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: created once per mount
	useEffect(() => {
		let editor: EditorView | undefined;
		let cancelled = false;
		void loadCodeMirror().then(([autocomplete, lang, state, viewModule, setup]) => {
			if (cancelled || host.current === null) return;
			const { EditorView: View } = viewModule;
			editor = new View({
				parent: host.current,
				state: state.EditorState.create({
					doc: value,
					extensions: [
						setup.basicSetup,
						lang.markdown(),
						View.lineWrapping,
						autocomplete.autocompletion({
							override: [wikiLinkCompletions(() => latest.current.pageTitles)],
						}),
						View.contentAttributes.of({ "aria-labelledby": labelId, "aria-multiline": "true" }),
						View.updateListener.of((update) => {
							if (update.docChanged) latest.current.onChange(update.state.doc.toString());
						}),
					],
				}),
			});
			view.current = editor;
			setReady(true);
		});
		return () => {
			cancelled = true;
			editor?.destroy();
			view.current = null;
		};
	}, []);

	useEffect(() => {
		const editor = view.current;
		if (insert === undefined || editor === null) return;
		const at = editor.state.selection.main.head;
		editor.dispatch({
			changes: { from: at, insert: insert.text },
			selection: { anchor: at + insert.text.length },
		});
	}, [insert]);

	return (
		<div>
			<span id={labelId}>{label}</span>
			{!ready && <p>{t("common.loading")}</p>}
			<div ref={host} />
		</div>
	);
}
