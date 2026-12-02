import { QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "../lib/api.ts";
import type { ClientLogger } from "../lib/logger.ts";

/** One query client per app; every failed query is logged with its code and correlation ID. */
export function createQueryClient(logger: ClientLogger): QueryClient {
	return new QueryClient({
		queryCache: new QueryCache({
			onError(error) {
				// Not being signed in is an expected answer: the route guards handle it.
				if (error instanceof ApiError && error.code === "auth.unauthenticated") return;
				if (error instanceof ApiError) {
					logger.log(
						"warn",
						"api.request_failed",
						{ code: error.code, status: error.status ?? null },
						error.correlationId,
					);
				} else {
					logger.error("api.request_failed", error);
				}
			},
		}),
		defaultOptions: {
			queries: {
				// Errors are shown with a retry button instead of silent retries.
				retry: false,
				refetchOnWindowFocus: false,
			},
		},
	});
}
