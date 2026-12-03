import {
	CLOSE_CODE_CHANGED,
	CLOSE_DISPLAY_REMOVED,
	CLOSE_SESSION_ENDED,
	DISPLAY_VIEW,
	type DisplayView as DisplayContent,
	displayViewSchema,
	HEARTBEAT_INTERVAL_MS,
} from "@arathos/shared";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { DisplayCanvas, placeStyle } from "../components/DisplayCanvas.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { ApiError } from "../lib/api.ts";
import { checkDisplayCode } from "../lib/sessions.ts";
import { formValues } from "../lib/validation.ts";
import { widgetName } from "../lib/widget-name.ts";
import { DisplayWidget } from "../widgets/DisplayWidget.tsx";

const DISPLAY_ID_KEY = "arathos.displayId";

/** This screen's id, kept across reloads so it comes back as the same display. */
function displayId(): string {
	try {
		const known = localStorage.getItem(DISPLAY_ID_KEY);
		if (known !== null) return known;
		const id = crypto.randomUUID();
		localStorage.setItem(DISPLAY_ID_KEY, id);
		return id;
	} catch {
		return crypto.randomUUID();
	}
}

export type DisplayEnding = "ended" | "removed" | "changed" | "invalid";

/** Options for tests: a fake WebSocket, and the socket URL. */
export const displaySocket = {
	WebSocket: globalThis.WebSocket as new (url: string) => WebSocket,
	url: (code: string, id: string) => {
		const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
		return `${protocol}//${window.location.host}/api/display/ws?code=${encodeURIComponent(code)}&display=${encodeURIComponent(id)}`;
	},
};

/**
 * `/display` and `/display/<code>` (E7.2): no account, no app chrome. It asks for a room
 * code, then shows the display view, and reconnects by itself (E10.2, E10.4).
 */
export function Display() {
	const { code } = useParams({ strict: false }) as { code?: string };
	const [ending, setEnding] = useState<DisplayEnding | undefined>();
	if (code === undefined || ending !== undefined)
		return <CodePrompt ending={ending} onCode={() => setEnding(undefined)} />;
	return <DisplayView key={code} code={code} onEnd={setEnding} />;
}

function CodePrompt({ ending, onCode }: { ending: DisplayEnding | undefined; onCode: () => void }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const navigate = useNavigate();
	const [error, setError] = useState<unknown>(null);
	const [pending, setPending] = useState(false);
	return (
		<main className="display-prompt">
			<h1>{t("display.title")}</h1>
			{ending !== undefined && <p role="status">{t(`display.${ending}`)}</p>}
			<Form
				onSubmit={async (event) => {
					event.preventDefault();
					const code = formValues(event.currentTarget, "code")
						.code.replace(/[\s-]/g, "")
						.toUpperCase();
					setPending(true);
					setError(null);
					try {
						await checkDisplayCode(code);
						logger.log("info", "display.code_accepted");
						onCode();
						void navigate({ to: "/display/$code", params: { code } });
					} catch (caught) {
						setError(caught);
					} finally {
						setPending(false);
					}
				}}
			>
				<TextInput
					name="code"
					label={t("display.code")}
					autoComplete="off"
					validate={(value) => (value.trim() === "" ? t("validation.required") : undefined)}
				/>
				{error !== null && <ErrorMessage error={error} />}
				<Button type="submit" isPending={pending}>
					{t("display.connect")}
				</Button>
			</Form>
		</main>
	);
}

function DisplayView({ code, onEnd }: { code: string; onEnd: (ending: DisplayEnding) => void }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const [state, setState] = useState<"connecting" | "connected" | "reconnecting">("connecting");
	const [content, setContent] = useState<DisplayContent>({ widgets: [], layout: [] });

	useEffect(() => {
		const id = displayId();
		let socket: WebSocket | undefined;
		let stopped = false;
		let attempt = 0;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let ping: ReturnType<typeof setInterval> | undefined;

		const open = async () => {
			// A code that no longer works goes back to the prompt instead of retrying forever.
			try {
				await checkDisplayCode(code);
			} catch (error) {
				if (stopped) return;
				if (error instanceof ApiError && error.code === "session.invalid_code") {
					onEnd("invalid");
					return;
				}
				schedule();
				return;
			}
			if (stopped) return;
			const ws = new displaySocket.WebSocket(displaySocket.url(code, id));
			socket = ws;
			ws.addEventListener("message", (event) => {
				const message = parseMessage(event.data);
				if (message?.type === "display.ready") {
					attempt = 0;
					setState("connected");
					logger.log("info", "display.connected");
				} else if (message?.type === DISPLAY_VIEW) {
					const view = displayViewSchema.safeParse(message);
					if (view.success) setContent(view.data);
				}
			});
			ws.addEventListener("close", (event) => {
				clearInterval(ping);
				if (stopped || socket !== ws) return;
				const ending =
					event.code === CLOSE_SESSION_ENDED
						? "ended"
						: event.code === CLOSE_DISPLAY_REMOVED
							? "removed"
							: event.code === CLOSE_CODE_CHANGED
								? "changed"
								: undefined;
				logger.log("info", "display.closed", { code: event.code });
				if (ending !== undefined) onEnd(ending);
				else schedule();
			});
			ping = setInterval(() => ws.send(JSON.stringify({ type: "ping" })), HEARTBEAT_INTERVAL_MS);
		};
		const schedule = () => {
			setState("reconnecting");
			const delay = Math.min(10_000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
			attempt += 1;
			retry = setTimeout(() => void open(), delay);
		};
		void open();
		return () => {
			stopped = true;
			clearTimeout(retry);
			clearInterval(ping);
			socket?.close(1000, "left");
		};
	}, [code, onEnd, logger]);

	const byId = new Map(content.widgets.map((widget) => [widget.id, widget]));
	return (
		<main className="display-view" aria-label={t("display.view")}>
			{content.widgets.length === 0 && <p className="display-empty muted">{t("display.empty")}</p>}
			<DisplayCanvas layout={content.layout} label={t("display.canvas")}>
				{(item, layer) => {
					const widget = byId.get(item.i);
					return widget === undefined ? null : (
						<section
							key={item.i}
							className="display-item"
							style={placeStyle(item, layer)}
							aria-label={widgetName(t, widget)}
						>
							<DisplayWidget code={code} widget={widget} />
						</section>
					);
				}}
			</DisplayCanvas>
			<p
				className={state === "connected" ? "display-indicator" : "display-indicator away"}
				role="status"
			>
				{t(`display.${state}`)}
			</p>
		</main>
	);
}

function parseMessage(data: unknown): { type?: unknown } | undefined {
	try {
		const parsed: unknown = JSON.parse(String(data));
		return typeof parsed === "object" && parsed !== null ? parsed : undefined;
	} catch {
		return undefined;
	}
}
