import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "../lib/api.ts";
import type { ClientLogger } from "../lib/logger.ts";

/** One query client per app; every failed query is logged with its code and correlation ID. */
export function createQueryClient(logger: ClientLogger): QueryClient {
	/**
	 * "Not signed in" or "no access" means the session may have changed (another tab signed
	 * in as someone else, or it expired): re-check who is signed in.
	 */
	const recheckSession = (error: unknown) => {
		if (
			error instanceof ApiError &&
			(error.code === "auth.unauthenticated" || error.code === "common.forbidden")
		) {
			void client.invalidateQueries({ queryKey: ["me"] });
		}
	};

	const client: QueryClient = new QueryClient({
		mutationCache: new MutationCache({ onError: recheckSession }),
		queryCache: new QueryCache({
			onError(error, query) {
				if (query.queryKey[0] !== "me") recheckSession(error);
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
	return client;
}
