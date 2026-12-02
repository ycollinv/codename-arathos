import type { ServerMessage } from "@arathos/shared";

/**
 * A stand-in for the browser's WebSocket. Tests open it, push server messages into it and
 * read what the client sent.
 */
export class FakeSocket extends EventTarget {
	static instances: FakeSocket[] = [];
	static get last(): FakeSocket {
		const socket = FakeSocket.instances.at(-1);
		if (socket === undefined) throw new Error("no socket was opened");
		return socket;
	}

	readyState = 0;
	sent: Record<string, unknown>[] = [];
	closedWith: number | undefined;

	constructor(readonly url: string) {
		super();
		FakeSocket.instances.push(this);
	}

	/** Answers what the client sends, like a server would (for example acks to commands). */
	respond: ((message: Record<string, unknown>) => ServerMessage | undefined) | undefined;

	send(data: string): void {
		const message = JSON.parse(data) as Record<string, unknown>;
		this.sent.push(message);
		const answer = this.respond?.(message);
		if (answer !== undefined) queueMicrotask(() => this.receive(answer));
	}

	close(code = 1000): void {
		if (this.readyState === 3) return;
		this.closedWith = code;
		this.readyState = 3;
	}

	/** The server accepts the connection and welcomes the user. */
	open(userId = "u-player", epoch = "epoch-1"): void {
		this.readyState = 1;
		this.receive({ v: 1, kind: "welcome", userId, epoch });
	}

	receive(message: ServerMessage): void {
		this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
	}

	/** The connection ends (the server closed it, or the network dropped). */
	drop(code = 1006): void {
		this.readyState = 3;
		this.dispatchEvent(new CloseEvent("close", { code }));
	}

	sentOfKind(kind: string): Record<string, unknown>[] {
		return this.sent.filter((message) => message["kind"] === kind);
	}
}

/**
 * Waits for the tab's socket, opens it as `userId` and acknowledges every command with
 * `results[type]` (or `{}`); a function result can fail the command instead.
 */
export async function liveSocket(
	userId: string,
	results: Record<string, unknown> = {},
	waitFor: (check: () => void) => Promise<unknown> = defaultWait,
): Promise<FakeSocket> {
	await waitFor(() => {
		if (FakeSocket.instances.length === 0) throw new Error("no socket yet");
	});
	const socket = FakeSocket.last;
	socket.respond = (message) => {
		if (message["kind"] !== "command") return undefined;
		const result = results[String(message["type"])];
		const id = String(message["id"]);
		if (typeof result === "string")
			return { v: 1, kind: "ack", id, ok: false, code: result as never };
		return { v: 1, kind: "ack", id, ok: true, result: result ?? {} };
	};
	socket.open(userId);
	return socket;
}

async function defaultWait(check: () => void): Promise<void> {
	for (let i = 0; i < 100; i++) {
		try {
			check();
			return;
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	}
	check();
}
