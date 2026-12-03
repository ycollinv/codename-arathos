import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

/**
 * Combat tracker (E9.5, ADR 0031): a shared table of combatants, each with an identity and
 * a free-text value, and one highlighted row for the current turn.
 */
export const COMBAT_MAX_ENTRIES = 50;
export const COMBAT_TEXT_MAX = 100;
export const COMBAT_FIELDS = ["name", "value"] as const;
export type CombatField = (typeof COMBAT_FIELDS)[number];

const text = z.string().max(COMBAT_TEXT_MAX);
export const combatEntrySchema = z.object({ id: z.string(), name: text, value: text });
export const combatStateSchema = z.object({
	entries: z.array(combatEntrySchema).max(COMBAT_MAX_ENTRIES),
	/** The highlighted row (the current turn), if any. */
	current: z.string().nullable(),
});
export type CombatState = z.infer<typeof combatStateSchema>;

export const combatTrackerWidget: WidgetDefinition<CombatState> = {
	type: "combat-tracker",
	hasPlayerControls: true,
	stateSchema: combatStateSchema,
	initialState: () => ({ entries: [], current: null }),
};

/** Commands, registered in the protocol registry by the server (E13.5). */
export const COMBAT_ADD = "widget.combat_tracker.add";
export const COMBAT_REMOVE = "widget.combat_tracker.remove";
export const COMBAT_EDIT = "widget.combat_tracker.edit";
export const COMBAT_MOVE = "widget.combat_tracker.move";
export const COMBAT_SORT = "widget.combat_tracker.sort";
/** DMs only. */
export const COMBAT_HIGHLIGHT = "widget.combat_tracker.highlight";
export const COMBAT_STEP = "widget.combat_tracker.step";

const target = { campaignId: z.string().min(1), widgetId: z.string().min(1) };
export const combatTargetSchema = z.object(target);
export const combatAddSchema = z.object({ ...target, name: text, value: text });
export const combatEntryTargetSchema = z.object({ ...target, entryId: z.string().min(1) });
export const combatEditSchema = z.object({
	...target,
	entryId: z.string().min(1),
	field: z.enum(COMBAT_FIELDS),
	text,
});
export const combatMoveSchema = z.object({
	...target,
	entryId: z.string().min(1),
	direction: z.enum(["up", "down"]),
});
export const combatHighlightSchema = z.object({ ...target, entryId: z.string().min(1).nullable() });
export const combatStepSchema = z.object({ ...target, direction: z.enum(["next", "previous"]) });

/** Everyone at the table and the display view see the same table. */
export const combatViewSchema = combatStateSchema;
export type CombatView = CombatState;

/** A value counts as a number when it is one, written plainly ("12", "-3", "4.5", "4,5"). */
export function numericValue(value: string): number | undefined {
	const trimmed = value.trim();
	if (!/^[-+]?\d+([.,]\d+)?$/.test(trimmed)) return undefined;
	return Number(trimmed.replace(",", "."));
}

/**
 * Quick sort (E9.5): highest value first; values that aren't numbers go to the bottom in
 * their current order. Equal values keep their order.
 */
export function sortByValue<T extends { value: string }>(entries: readonly T[]): T[] {
	const numbered = entries
		.map((entry, index) => ({ entry, index, n: numericValue(entry.value) }))
		.filter((item): item is { entry: T; index: number; n: number } => item.n !== undefined)
		.sort((a, b) => b.n - a.n || a.index - b.index)
		.map((item) => item.entry);
	const rest = entries.filter((entry) => numericValue(entry.value) === undefined);
	return [...numbered, ...rest];
}

/** The next or previous row, wrapping around; from no highlight, the first or last row. */
export function step(
	entries: readonly { id: string }[],
	current: string | null,
	direction: "next" | "previous",
): string | null {
	if (entries.length === 0) return null;
	const index = entries.findIndex((entry) => entry.id === current);
	if (index === -1) return (direction === "next" ? entries[0] : entries.at(-1))?.id ?? null;
	const offset = direction === "next" ? 1 : -1;
	return entries[(index + offset + entries.length) % entries.length]?.id ?? null;
}
