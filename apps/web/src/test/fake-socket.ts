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

	send(data: string): void {
		this.sent.push(JSON.parse(data) as Record<string, unknown>);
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
