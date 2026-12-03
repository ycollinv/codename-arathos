import {
	PARTY_ADD,
	PARTY_EDIT,
	PARTY_REMOVE,
	PARTY_TEXT_MAX,
	type PartyField,
	type PartyView,
	partyViewSchema,
} from "@arathos/widget-party";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button, Form, Input, TextField } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { useRealtime } from "../app/realtime-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { searchQuery } from "../lib/pages.ts";
import { getTabAccount } from "../lib/tab-account.ts";
import { formValues } from "../lib/validation.ts";
import { PartyEntry } from "./PartyEntry.tsx";

const enc = encodeURIComponent;
/** An entry's thumbnail on a dashboard; the account goes in the URL (ADR 0014). */
export const partyImageUrl = (campaignId: string, widgetId: string, entryId: string) => {
	const account = getTabAccount();
	return `/api/campaigns/${enc(campaignId)}/widgets/${enc(widgetId)}/images/${enc(entryId)}${
		account === undefined ? "" : `?as=${enc(account)}`
	}`;
};

/**
 * The party's controls (E9.4), the same for DMs and players at the table: add a page,
 * edit any entry's three fields, remove entries. Fields save when you leave them.
 */
export function PartyControls({
	campaignId,
	widgetId,
	view: raw,
}: {
	campaignId: string;
	widgetId: string;
	view: unknown;
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const realtime = useRealtime();
	const queryClient = useQueryClient();
	const parsed = partyViewSchema.safeParse(raw);
	const view: PartyView = parsed.success ? parsed.data : { entries: [] };
	const refresh = () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] });
	const target = { campaignId, widgetId };
	const edit = useMutation({
		mutationFn: (change: { entryId: string; field: PartyField; text: string }) =>
			realtime.command(
				PARTY_EDIT,
				{ ...target, ...change },
				logger.action("widget.party.edit_submitted", {
					...target,
					entryId: change.entryId,
					field: change.field,
				}),
			),
		onSettled: refresh,
	});
	const remove = useMutation({
		mutationFn: (entryId: string) =>
			realtime.command(
				PARTY_REMOVE,
				{ ...target, entryId },
				logger.action("widget.party.remove_pressed", { ...target, entryId }),
			),
		onSettled: refresh,
	});
	const error = edit.error ?? remove.error;

	return (
		<div className="party">
			{error !== null && <ErrorMessage error={error} />}
			{view.entries.length === 0 && <p className="muted">{t("party.none")}</p>}
			<ul aria-label={t("party.entries")} className="party-entries">
				{view.entries.map((entry, index) => {
					const name = entry.top.trim() === "" ? t("party.entry", { n: index + 1 }) : entry.top;
					return (
						<li key={entry.id} aria-label={name}>
							<PartyEntry
								entry={entry}
								imageUrl={partyImageUrl(campaignId, widgetId, entry.id)}
								field={(field) => (
									<FieldInput
										key={`${field}:${entry[field]}`}
										label={t(`party.fields.${field}`, { name })}
										value={entry[field]}
										onSave={(text) => edit.mutate({ entryId: entry.id, field, text })}
									/>
								)}
							/>
							<Button onPress={() => remove.mutate(entry.id)}>{t("party.remove", { name })}</Button>
						</li>
					);
				})}
			</ul>
			<AddEntry campaignId={campaignId} widgetId={widgetId} />
		</div>
	);
}

/** A field that keeps what you type until you leave it, then saves if it changed. */
function FieldInput({
	label,
	value,
	onSave,
}: {
	label: string;
	value: string;
	onSave: (text: string) => void;
}) {
	const [text, setText] = useState(value);
	const saved = useRef(value);
	const save = () => {
		if (text === saved.current) return;
		saved.current = text;
		onSave(text);
	};
	return (
		<TextField
			aria-label={label}
			value={text}
			onChange={setText}
			maxLength={PARTY_TEXT_MAX}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter") save();
			}}
		>
			<Input />
		</TextField>
	);
}

/** Adding an entry: search for a page I can read and pick it (E9.4). */
function AddEntry({ campaignId, widgetId }: { campaignId: string; widgetId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const realtime = useRealtime();
	const queryClient = useQueryClient();
	const [query, setQuery] = useState("");
	const results = useQuery(searchQuery(campaignId, query));
	const pages = [...new Map((results.data ?? []).map((r) => [r.pageId, r.pageTitle]))];
	const add = useMutation({
		mutationFn: (pageId: string) =>
			realtime.command(
				PARTY_ADD,
				{ campaignId, widgetId, pageId },
				logger.action("widget.party.add_pressed", { campaignId, widgetId }),
			),
		onSuccess: () => setQuery(""),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] }),
	});
	return (
		<>
			<Form
				role="search"
				onSubmit={(event) => {
					event.preventDefault();
					setQuery(formValues(event.currentTarget, "q").q);
				}}
			>
				<TextInput name="q" label={t("party.find")} />
				<Button type="submit">{t("wikiWidget.search")}</Button>
			</Form>
			{add.error !== null && <ErrorMessage error={add.error} />}
			{query !== "" && results.isSuccess && pages.length === 0 && (
				<p className="muted">{t("search.none")}</p>
			)}
			{pages.length > 0 && (
				<ul aria-label={t("wikiWidget.results")}>
					{pages.map(([id, title]) => (
						<li key={id}>
							<Button onPress={() => add.mutate(id)} isPending={add.isPending}>
								{t("party.add", { title })}
							</Button>
						</li>
					))}
				</ul>
			)}
		</>
	);
}
