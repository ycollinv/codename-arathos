import type { DisplayItem, DisplayLayout } from "@arathos/shared";
import type { CSSProperties, ReactNode, Ref } from "react";

/** An item's place, as percentages of the canvas: the same at every resolution (E8.6). */
export function placeStyle(item: DisplayItem, layer: number): CSSProperties {
	return {
		left: `${item.x * 100}%`,
		top: `${item.y * 100}%`,
		width: `${item.w * 100}%`,
		height: `${item.h * 100}%`,
		zIndex: layer + 1,
	};
}

/**
 * The 16:9 display view canvas (E8.6). Items are drawn in layout order, later ones on top;
 * `children` renders each one's content.
 */
export function DisplayCanvas({
	layout,
	label,
	className,
	canvasRef,
	children,
}: {
	layout: DisplayLayout;
	label: string;
	className?: string;
	canvasRef?: Ref<HTMLElement>;
	children: (item: DisplayItem, layer: number) => ReactNode;
}) {
	return (
		<section
			ref={canvasRef}
			aria-label={label}
			className={className === undefined ? "display-canvas" : `display-canvas ${className}`}
		>
			{layout.map((item, layer) => children(item, layer))}
		</section>
	);
}
