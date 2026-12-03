import {
	COMBAT_ADD,
	COMBAT_EDIT,
	COMBAT_HIGHLIGHT,
	COMBAT_MOVE,
	COMBAT_REMOVE,
	COMBAT_SORT,
	COMBAT_STEP,
	COMBAT_TEXT_MAX,
	type CombatView,
	combatViewSchema,
} from "@arathos/widget-combat-tracker";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { useRealtime } from "../app/realtime-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { SavingField } from "../components/SavingField.tsx";

export function parseCombat(raw: unknown): CombatView {
	const parsed = combatViewSchema.safeParse(raw);
	return parsed.success ? parsed.data : { entries: [], current: null };
}

/**
 * The combat tracker's controls (E9.5): anyone at the table adds, edits, moves, sorts and
 * removes rows; only DMs move the highlight (next, previous, or a row directly).
 */
export function CombatControls({
	campaignId,
	widgetId,
	version,
	view: raw,
	isDm,
}: {
	campaignId: string;
	widgetId: string;
	/** The widget's version as last fetched; resent commands check it (E10.3). */
	version?: number | undefined;
	view: unknown;
	isDm: boolean;
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const realtime = useRealtime();
	const queryClient = useQueryClient();
	const view = parseCombat(raw);
	const ids = { campaignId, widgetId };
	const target = { ...ids, version };
	const run = useMutation({
		mutationFn: ({ type, payload = {} }: { type: string; payload?: object }) =>
			realtime.command(
				type,
				{ ...target, ...payload },
				logger.action("widget.combat_tracker.command_sent", { ...ids, type }),
			),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] }),
	});
	const send = (type: string, payload?: object) =>
		run.mutate(payload === undefined ? { type } : { type, payload });
	const last = view.entries.length - 1;

	return (
		<div className="combat">
			{run.error !== null && <ErrorMessage error={run.error} />}
			<div className="toolbar">
				<Button onPress={() => send(COMBAT_ADD, { name: "", value: "" })}>{t("combat.add")}</Button>
				<Button onPress={() => send(COMBAT_SORT)} isDisabled={view.entries.length < 2}>
					{t("combat.sort")}
				</Button>
				{isDm && (
					<>
						<Button
							onPress={() => send(COMBAT_STEP, { direction: "previous" })}
							isDisabled={view.entries.length === 0}
						>
							{t("combat.previous")}
						</Button>
						<Button
							onPress={() => send(COMBAT_STEP, { direction: "next" })}
							isDisabled={view.entries.length === 0}
						>
							{t("combat.next")}
						</Button>
					</>
				)}
			</div>
			{view.entries.length === 0 ? (
				<p className="muted">{t("combat.none")}</p>
			) : (
				<table className="combat-table">
					<thead>
						<tr>
							<th scope="col">{t("combat.name")}</th>
							<th scope="col">{t("combat.value")}</th>
							<th scope="col">{t("combat.actions")}</th>
						</tr>
					</thead>
					<tbody>
						{view.entries.map((entry, index) => {
							const name =
								entry.name.trim() === "" ? t("combat.row", { n: index + 1 }) : entry.name;
							const current = view.current === entry.id;
							return (
								<tr key={entry.id} aria-current={current ? "true" : undefined}>
									<td>
										<SavingField
											key={`name:${entry.name}`}
											label={t("combat.nameOf", { name })}
											value={entry.name}
											maxLength={COMBAT_TEXT_MAX}
											onSave={(text) =>
												send(COMBAT_EDIT, { entryId: entry.id, field: "name", text })
											}
										/>
									</td>
									<td>
										<SavingField
											key={`value:${entry.value}`}
											label={t("combat.valueOf", { name })}
											value={entry.value}
											maxLength={COMBAT_TEXT_MAX}
											onSave={(text) =>
												send(COMBAT_EDIT, { entryId: entry.id, field: "value", text })
											}
										/>
									</td>
									<td className="toolbar">
										{current && <span className="badge">{t("combat.current")}</span>}
										{isDm && !current && (
											<Button onPress={() => send(COMBAT_HIGHLIGHT, { entryId: entry.id })}>
												{t("combat.highlight", { name })}
											</Button>
										)}
										<Button
											onPress={() => send(COMBAT_MOVE, { entryId: entry.id, direction: "up" })}
											isDisabled={index === 0}
										>
											{t("combat.up", { name })}
										</Button>
										<Button
											onPress={() => send(COMBAT_MOVE, { entryId: entry.id, direction: "down" })}
											isDisabled={index === last}
										>
											{t("combat.down", { name })}
										</Button>
										<Button onPress={() => send(COMBAT_REMOVE, { entryId: entry.id })}>
											{t("combat.remove", { name })}
										</Button>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			)}
		</div>
	);
}
