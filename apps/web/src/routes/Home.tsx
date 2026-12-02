import { healthResponseSchema } from "@arathos/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { apiRequest } from "../lib/api.ts";
import { meQuery } from "../lib/auth.ts";

const healthQueryKey = ["health"] as const;

/** Signed-in home page. The campaign list arrives in milestone 2.1 (story E2.6). */
export function Home() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const me = useQuery(meQuery);
	const health = useQuery({
		queryKey: healthQueryKey,
		queryFn: () => apiRequest("/api/health", healthResponseSchema),
	});

	const retry = () => {
		const correlationId = logger.action("ui.retry", { target: "health" });
		void queryClient.fetchQuery({
			queryKey: healthQueryKey,
			queryFn: () => apiRequest("/api/health", healthResponseSchema, { correlationId }),
		});
	};

	return (
		<>
			<h1>{t("home.title")}</h1>
			{me.isSuccess && <p>{t("home.signedInAs", { username: me.data.username })}</p>}
			{health.isPending && <Loading />}
			{health.isError && <ErrorMessage error={health.error} onRetry={retry} />}
			{health.isSuccess && <p>{t("home.serverVersion", { version: health.data.version })}</p>}
		</>
	);
}
