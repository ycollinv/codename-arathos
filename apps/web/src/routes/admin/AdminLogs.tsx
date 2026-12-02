import type { LogEntry, LogQuery } from "@arathos/shared";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
	Button,
	Form,
	Label,
	ListBox,
	ListBoxItem,
	Popover,
	Select,
	SelectValue,
} from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../../app/logger-context.tsx";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import { Loading } from "../../components/Loading.tsx";
import { TextInput } from "../../components/TextInput.tsx";
import { adminUsersQuery, fetchLogPage } from "../../lib/admin.ts";
import { formatDateTime } from "../../lib/format.ts";

const LEVELS = ["debug", "info", "warn", "error", "fatal"] as const;
const ANY = "any";

/** A datetime-local value as epoch milliseconds, or undefined when empty. */
function toTimestamp(value: string): number | undefined {
	if (value === "") return undefined;
	const time = new Date(value).getTime();
	return Number.isNaN(time) ? undefined : time;
}

/** The admin log viewer (story E13.3): filter by user, session, correlation ID, level, time. */
export function AdminLogs() {
	const { t, i18n } = useTranslation();
	const logger = useLogger();
	const users = useQuery(adminUsersQuery);
	const [filters, setFilters] = useState<Omit<LogQuery, "before">>({});
	const [userId, setUserId] = useState<string>(ANY);
	const [level, setLevel] = useState<string>(ANY);
	const [correlationId, setCorrelationId] = useState("");
	const [sessionId, setSessionId] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");

	const pages = useInfiniteQuery({
		queryKey: ["admin", "logs", filters],
		queryFn: ({ pageParam }) =>
			fetchLogPage({ ...filters, ...(pageParam === null ? {} : { before: pageParam }) }),
		initialPageParam: null as number | null,
		getNextPageParam: (page) => page.nextBefore,
	});

	const apply = (next: Omit<LogQuery, "before">) => {
		logger.action("admin.logs_filtered");
		setFilters(next);
	};

	const showCorrelation = (id: string) => {
		setCorrelationId(id);
		apply({ ...filters, correlationId: id });
	};

	const entries: LogEntry[] = pages.data?.pages.flatMap((page) => page.entries) ?? [];

	return (
		<>
			<h1>{t("admin.logs.title")}</h1>
			<Form
				onSubmit={(event) => {
					event.preventDefault();
					const fromTs = toTimestamp(from);
					const toTs = toTimestamp(to);
					apply({
						...(userId === ANY ? {} : { userId }),
						...(level === ANY ? {} : { level: level as LogQuery["level"] }),
						...(correlationId.trim() === "" ? {} : { correlationId: correlationId.trim() }),
						...(sessionId.trim() === "" ? {} : { sessionId: sessionId.trim() }),
						...(fromTs === undefined ? {} : { from: fromTs }),
						...(toTs === undefined ? {} : { to: toTs }),
					});
				}}
			>
				<Select selectedKey={userId} onSelectionChange={(key) => setUserId(String(key))}>
					<Label>{t("admin.logs.user")}</Label>
					<Button>
						<SelectValue />
					</Button>
					<Popover>
						<ListBox>
							<ListBoxItem id={ANY}>{t("admin.logs.anyone")}</ListBoxItem>
							{(users.data ?? []).map((user) => (
								<ListBoxItem key={user.id} id={user.id}>
									{user.username}
								</ListBoxItem>
							))}
						</ListBox>
					</Popover>
				</Select>
				<Select selectedKey={level} onSelectionChange={(key) => setLevel(String(key))}>
					<Label>{t("admin.logs.level")}</Label>
					<Button>
						<SelectValue />
					</Button>
					<Popover>
						<ListBox>
							<ListBoxItem id={ANY}>{t("admin.logs.anyLevel")}</ListBoxItem>
							{LEVELS.map((name) => (
								<ListBoxItem key={name} id={name}>
									{t(`admin.logs.levels.${name}`)}
								</ListBoxItem>
							))}
						</ListBox>
					</Popover>
				</Select>
				<TextInput
					label={t("admin.logs.correlationId")}
					value={correlationId}
					onChange={setCorrelationId}
				/>
				<TextInput label={t("admin.logs.sessionId")} value={sessionId} onChange={setSessionId} />
				<label>
					{t("admin.logs.from")}{" "}
					<input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
				</label>{" "}
				<label>
					{t("admin.logs.to")}{" "}
					<input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
				</label>{" "}
				<Button type="submit">{t("admin.logs.apply")}</Button>
			</Form>

			{pages.isPending && <Loading />}
			{pages.isError && <ErrorMessage error={pages.error} onRetry={() => void pages.refetch()} />}
			{pages.isSuccess && entries.length === 0 && <p>{t("admin.logs.empty")}</p>}
			{entries.length > 0 && (
				<table>
					<thead>
						<tr>
							<th scope="col">{t("admin.logs.time")}</th>
							<th scope="col">{t("admin.logs.level")}</th>
							<th scope="col">{t("admin.logs.source")}</th>
							<th scope="col">{t("admin.logs.event")}</th>
							<th scope="col">{t("admin.logs.user")}</th>
							<th scope="col">{t("admin.logs.correlationId")}</th>
							<th scope="col">{t("admin.logs.details")}</th>
						</tr>
					</thead>
					<tbody>
						{entries.map((entry) => (
							<tr key={entry.id}>
								<td>{formatDateTime(entry.ts, i18n.language)}</td>
								<td>{t(`admin.logs.levels.${entry.level}`, { defaultValue: entry.level })}</td>
								<td>{t(`admin.logs.sources.${entry.source}`)}</td>
								<td>
									<code>{entry.event}</code>
								</td>
								<td>{entry.username ?? entry.userId ?? ""}</td>
								<td>
									{entry.correlationId !== null && (
										<Button
											onPress={() =>
												entry.correlationId !== null && showCorrelation(entry.correlationId)
											}
											aria-label={t("admin.logs.showCorrelation", { id: entry.correlationId })}
										>
											<code>{entry.correlationId.slice(0, 8)}</code>
										</Button>
									)}
								</td>
								<td>{entry.meta === null ? "" : <code>{JSON.stringify(entry.meta)}</code>}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			{pages.hasNextPage && (
				<Button onPress={() => void pages.fetchNextPage()} isPending={pages.isFetchingNextPage}>
					{t("admin.logs.older")}
				</Button>
			)}
		</>
	);
}
