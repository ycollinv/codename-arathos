import {
	type DisplayItem,
	type DisplayLayout,
	type DmWidget,
	MIN_DISPLAY_SIZE,
	placeInFreeSpace,
} from "@arathos/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import Moveable from "react-moveable";
import { useLogger } from "../app/logger-context.tsx";
import { DisplayCanvas, placeStyle } from "../components/DisplayCanvas.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { widgetName } from "../lib/widget-name.ts";
import { dashboardQuery, SAVE_DELAY_MS, saveDisplayLayout } from "../lib/widgets.ts";

/** Arrow keys move the selected widget this far (Shift: five times as far). */
const KEY_STEP = 0.01;

/**
 * The display view editor (E8.6): a scaled 16:9 preview where the DM drags, resizes and
 * layers widgets freely (react-moveable). Places are fractions of the canvas; changes go
 * to every display once saved.
 */
export function DisplayEditor({
	campaignId,
	widgets,
	saved,
}: {
	campaignId: string;
	widgets: DmWidget[];
	saved: DisplayLayout;
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [draft, setDraft] = useState<DisplayLayout>();
	const [selected, setSelected] = useState<string>();
	const canvas = useRef<HTMLElement>(null);
	const elements = useRef(new Map<string, HTMLElement>());
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const save = useMutation({
		mutationFn: (layout: DisplayLayout) =>
			saveDisplayLayout(
				campaignId,
				layout,
				logger.action("display.arranged", { campaignId, panels: layout.length }),
			),
		// Keep showing the change until the saved layout has been fetched back.
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: dashboardQuery(campaignId).queryKey });
			setDraft(undefined);
		},
		onError: () => setDraft(undefined),
	});
	useEffect(() => () => clearTimeout(timer.current), []);

	const layout = withEveryWidget(
		widgets.map((widget) => widget.id),
		draft ?? saved,
	);
	const byId = new Map(widgets.map((widget) => [widget.id, widget]));
	const index = layout.findIndex((item) => item.i === selected);
	const current = layout[index];

	const change = (next: DisplayLayout) => {
		setDraft(next);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => save.mutate(next), SAVE_DELAY_MS);
	};
	const update = (id: string, place: Omit<DisplayItem, "i">) =>
		change(layout.map((item) => (item.i === id ? { i: id, ...clamp(place) } : item)));
	const layer = (by: 1 | -1) => {
		if (current === undefined) return;
		const next = layout.filter((item) => item.i !== current.i);
		next.splice(index + by, 0, current);
		change(next);
	};
	/** Reads an element's place back from the pixels Moveable left on it. */
	const commit = (element: HTMLElement | SVGElement, id: string) => {
		const box = canvas.current;
		if (box === null || !(element instanceof HTMLElement)) return;
		update(id, {
			x: element.offsetLeft / box.clientWidth,
			y: element.offsetTop / box.clientHeight,
			w: element.offsetWidth / box.clientWidth,
			h: element.offsetHeight / box.clientHeight,
		});
	};
	const onKey = (event: KeyboardEvent, item: DisplayItem) => {
		const step = event.shiftKey ? KEY_STEP * 5 : KEY_STEP;
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step],
		};
		const move = moves[event.key];
		if (move === undefined) return;
		event.preventDefault();
		update(item.i, { ...item, x: item.x + move[0], y: item.y + move[1] });
	};

	const target = selected === undefined ? undefined : elements.current.get(selected);
	const box = canvas.current;
	// Moveable needs a laid-out canvas; test environments have none.
	const canMove = target !== undefined && box !== null && box.clientWidth > 0;

	return (
		<>
			<p className="muted">{t("widgets.displayHint")}</p>
			<div className="toolbar">
				<Button
					isDisabled={current === undefined || index === layout.length - 1}
					onPress={() => layer(1)}
				>
					{t("widgets.bringForward")}
				</Button>
				<Button isDisabled={current === undefined || index === 0} onPress={() => layer(-1)}>
					{t("widgets.sendBack")}
				</Button>
			</div>
			{save.error !== null && <ErrorMessage error={save.error} />}
			<DisplayCanvas
				layout={layout}
				label={t("widgets.displayPreview")}
				className="display-preview"
				canvasRef={canvas}
			>
				{(item, order) => {
					const widget = byId.get(item.i);
					if (widget === undefined) return null;
					return (
						<button
							key={item.i}
							type="button"
							ref={(element) => {
								if (element === null) elements.current.delete(item.i);
								else elements.current.set(item.i, element);
							}}
							className="display-item"
							style={placeStyle(item, order)}
							aria-pressed={selected === item.i}
							onClick={() => setSelected(item.i)}
							onFocus={() => setSelected(item.i)}
							onKeyDown={(event) => onKey(event, item)}
						>
							{widgetName(t, widget)}
							{!widget.enabled && <span className="badge">{t("widgets.off")}</span>}
						</button>
					);
				}}
			</DisplayCanvas>
			{canMove && selected !== undefined && (
				<Moveable
					target={target}
					draggable
					resizable
					origin={false}
					bounds={{
						left: 0,
						top: 0,
						right: box.clientWidth,
						bottom: box.clientHeight,
						position: "css",
					}}
					onDrag={({ target: element, left, top }) => {
						element.style.left = `${left}px`;
						element.style.top = `${top}px`;
					}}
					onDragEnd={({ target: element }) => commit(element, selected)}
					onResize={({ target: element, width, height, drag }) => {
						element.style.width = `${width}px`;
						element.style.height = `${height}px`;
						element.style.left = `${drag.left}px`;
						element.style.top = `${drag.top}px`;
					}}
					onResizeEnd={({ target: element }) => commit(element, selected)}
				/>
			)}
		</>
	);
}

/** Saved places, plus free-space places for widgets added before there were any. */
export function withEveryWidget(ids: readonly string[], layout: DisplayLayout): DisplayLayout {
	const known = new Set(ids);
	const result = layout.filter((item) => known.has(item.i));
	for (const id of ids) {
		if (!result.some((item) => item.i === id)) result.push(placeInFreeSpace(result, id));
	}
	return result;
}

/** Keeps a place inside the canvas and above the minimum size. */
export function clamp({ x, y, w, h }: Omit<DisplayItem, "i">): Omit<DisplayItem, "i"> {
	const round = (n: number) => Math.round(n * 10_000) / 10_000;
	const width = round(Math.min(1, Math.max(MIN_DISPLAY_SIZE, w)));
	const height = round(Math.min(1, Math.max(MIN_DISPLAY_SIZE, h)));
	return {
		x: Math.min(1 - width, Math.max(0, round(x))),
		y: Math.min(1 - height, Math.max(0, round(y))),
		w: width,
		h: height,
	};
}
