import type { ErrorCode } from "@arathos/shared";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** HTTP status for each error code. */
export const ERROR_STATUS = {
	"common.internal": 500,
	"common.not_found": 404,
	"common.validation_failed": 400,
	"common.payload_too_large": 413,
} as const satisfies Record<ErrorCode, ContentfulStatusCode>;

/** Throw this from a route to answer with an error code; never with a sentence. */
export class AppError extends Error {
	override name = "AppError";
	constructor(readonly code: ErrorCode) {
		super(code);
	}

	get status(): ContentfulStatusCode {
		return ERROR_STATUS[this.code];
	}
}
