import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { createQueryClient } from "./app/query-client.ts";
import { createAppRouter } from "./app/router.tsx";
import { createI18n } from "./i18n/i18n.ts";
import { attachGlobalLogging, createClientLogger } from "./lib/logger.ts";

const logger = createClientLogger();
attachGlobalLogging(logger);

const i18n = createI18n();
const queryClient = createQueryClient(logger);
const router = createAppRouter({ queryClient, logger });

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");

createRoot(root).render(
	<StrictMode>
		<App i18n={i18n} queryClient={queryClient} logger={logger} router={router} />
	</StrictMode>,
);
