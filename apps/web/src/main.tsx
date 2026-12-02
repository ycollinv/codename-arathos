import "./styles/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { createQueryClient } from "./app/query-client.ts";
import { createAppRouter } from "./app/router.tsx";
import { createI18n } from "./i18n/i18n.ts";
import { attachGlobalLogging, createClientLogger } from "./lib/logger.ts";
import { RealtimeClient } from "./lib/realtime.ts";

const logger = createClientLogger();
attachGlobalLogging(logger);

const i18n = createI18n();
const queryClient = createQueryClient(logger);
const router = createAppRouter({ queryClient, logger });
const realtime = new RealtimeClient({
	logger,
	// The server speaks a newer protocol after an update: load the new app.
	onVersionMismatch: () => window.location.reload(),
});

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");

createRoot(root).render(
	<StrictMode>
		<App
			i18n={i18n}
			queryClient={queryClient}
			logger={logger}
			router={router}
			realtime={realtime}
		/>
	</StrictMode>,
);
