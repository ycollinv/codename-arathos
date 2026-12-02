import {
	ACCOUNT_HEADER,
	CORRELATION_HEADER,
	type CorrelationId,
	type ErrorCode,
	errorResponseSchema,
	newCorrelationId,
} from "@arathos/shared";
import type { z } from "zod";
import { getTabAccount } from "./tab-account.ts";

/** Server error codes plus the two failures only the browser can see. */
export type ClientErrorCode = ErrorCode | "client.network" | "client.bad_response";

export class ApiError extends Error {
	override name = "ApiError";
	constructor(
		readonly code: ClientErrorCode,
		readonly correlationId: CorrelationId,
		readonly status?: number,
	) {
		super(code);
	}

	/** The i18next key that explains this error to the user. */
	get messageKey(): string {
		return `errors.${this.code}`;
	}
}

export interface ApiRequestOptions {
	/** The user action this request belongs to; a new ID when omitted. */
	correlationId?: CorrelationId;
	init?: RequestInit;
	fetch?: typeof fetch;
}

/**
 * Calls the HTTP API with a correlation ID and validates the answer with a shared schema.
 * Failures become an ApiError carrying an error code, never a sentence.
 */
export async function apiRequest<T>(
	path: string,
	schema: z.ZodType<T>,
	options: ApiRequestOptions = {},
): Promise<T> {
	const correlationId = options.correlationId ?? newCorrelationId();
	const headers = new Headers(options.init?.headers);
	headers.set(CORRELATION_HEADER, correlationId);
	headers.set("accept", "application/json");
	// Which of this browser's accounts the request acts as (ADR 0014).
	const account = getTabAccount();
	if (account !== undefined) headers.set(ACCOUNT_HEADER, account);

	let response: Response;
	try {
		response = await (options.fetch ?? fetch)(path, { ...options.init, headers });
	} catch {
		throw new ApiError("client.network", correlationId);
	}

	const body: unknown = await response.json().catch(() => undefined);
	if (!response.ok) {
		const parsed = errorResponseSchema.safeParse(body);
		const code = parsed.success ? parsed.data.error.code : "client.bad_response";
		throw new ApiError(code, correlationId, response.status);
	}
	const parsed = schema.safeParse(body);
	if (!parsed.success) throw new ApiError("client.bad_response", correlationId, response.status);
	return parsed.data;
}
