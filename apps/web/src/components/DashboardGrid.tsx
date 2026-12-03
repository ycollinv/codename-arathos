import { DASHBOARD_COLUMNS, type DashboardLayout, type LayoutItem } from "@arathos/shared";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactGridLayout, { type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";

/** Below this width panels stack in layout order instead of forming a grid (ADR 0027). */
export const STACK_BELOW = 768;
const ROW_HEIGHT = 40;
const MARGIN = 12;
const NEW_PANEL = { w: 6, h: 6 };

export interface DashboardGridProps {
	/** Panels in the order they were added. */
	ids: readonly string[];
	/** Saved places; panels without one go below the others. */
	layout: DashboardLayout;
	/** Whether panels can be dragged (by `.panel-handle`) and resized. */
	editable: boolean;
	/** Called with the new grid after a drag or resize. */
	onChange?: (layout: DashboardLayout) => void;
	label: string;
	children: (id: string) => ReactNode;
}

/** A dashboard (E8.5): a 12-column grid on wide screens, one column on phones (E11.5). */
export function DashboardGrid({
	ids,
	layout,
	editable,
	onChange,
	label,
	children,
}: DashboardGridProps) {
	const container = useRef<HTMLDivElement>(null);
	const width = useWidth(container);
	const complete = completeLayout(ids, layout);

	return (
		<section ref={container} aria-label={label} className="dashboard">
			{width === undefined ? null : width < STACK_BELOW ? (
				<div className="dashboard-stack">
					{inReadingOrder(complete).map((item) => (
						<div key={item.i} className="panel">
							{children(item.i)}
						</div>
					))}
				</div>
			) : (
				<ReactGridLayout
					width={width}
					layout={complete}
					gridConfig={{
						cols: DASHBOARD_COLUMNS,
						rowHeight: ROW_HEIGHT,
						margin: [MARGIN, MARGIN],
						containerPadding: [0, 0],
					}}
					dragConfig={{ enabled: editable, handle: ".panel-handle" }}
					resizeConfig={{ enabled: editable }}
					onLayoutChange={(next: Layout) => {
						const saved = toSaved(next);
						if (onChange !== undefined && !sameLayout(saved, complete)) onChange(saved);
					}}
				>
					{inReadingOrder(complete).map((item) => (
						<div key={item.i} className="panel">
							{children(item.i)}
						</div>
					))}
				</ReactGridLayout>
			)}
		</section>
	);
}

/** Saved places of the given panels, with new panels added below the rest. */
export function completeLayout(ids: readonly string[], layout: DashboardLayout): DashboardLayout {
	const known = new Set(ids);
	const placed = layout.filter((item) => known.has(item.i));
	let bottom = Math.max(0, ...placed.map((item) => item.y + item.h));
	const has = new Set(placed.map((item) => item.i));
	const added = ids
		.filter((id) => !has.has(id))
		.map((i) => {
			const item = { i, x: 0, y: bottom, ...NEW_PANEL };
			bottom += NEW_PANEL.h;
			return item;
		});
	return [...placed, ...added];
}

/** Top to bottom, then left to right: the order panels stack in on phones. */
export function inReadingOrder(layout: DashboardLayout): DashboardLayout {
	return [...layout].sort((a, b) => a.y - b.y || a.x - b.x);
}

function toSaved(layout: Layout): DashboardLayout {
	return layout.map(({ i, x, y, w, h }: LayoutItem) => ({ i, x, y, w, h }));
}

function sameLayout(a: DashboardLayout, b: DashboardLayout): boolean {
	const key = (layout: DashboardLayout) =>
		JSON.stringify([...layout].sort((p, q) => p.i.localeCompare(q.i)));
	return key(a) === key(b);
}

/** The element's width, following resizes. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number | undefined {
	const [width, setWidth] = useState<number>();
	useLayoutEffect(() => {
		const element = ref.current;
		if (element !== null) setWidth(measure(element));
	}, [ref]);
	useEffect(() => {
		const element = ref.current;
		if (element === null || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => setWidth(measure(element)));
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return width;
}

// Test environments have no layout: fall back to the window's width.
const measure = (element: HTMLElement) => element.clientWidth || window.innerWidth;
