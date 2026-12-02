/** Dates and times are formatted with Intl in the UI language (story E13.4). */
export function formatDateTime(timestamp: number, locale: string): string {
	return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
		timestamp,
	);
}
