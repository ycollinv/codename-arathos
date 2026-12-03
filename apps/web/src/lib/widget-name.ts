import type { WidgetType } from "@arathos/shared";
import type { TFunction } from "i18next";

/** "Party", or "Party 2" from the second one on. */
export function widgetName(t: TFunction, widget: { type: WidgetType; number: number }): string {
	const type = t(`widgets.types.${widget.type}`);
	return widget.number === 1 ? type : t("widgets.numbered", { type, number: widget.number });
}
