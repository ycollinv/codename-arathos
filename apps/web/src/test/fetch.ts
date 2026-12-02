/** Headers of the nth call to a mocked fetch. */
export function requestHeaders(fetch: { mock: { calls: unknown[][] } }, n: number): Headers {
	const init = fetch.mock.calls[n]?.[1] as RequestInit | undefined;
	if (init === undefined) throw new Error(`fetch call ${n} had no options`);
	return new Headers(init.headers);
}
