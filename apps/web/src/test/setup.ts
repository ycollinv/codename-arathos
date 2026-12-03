import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { clearTabAccount } from "../lib/tab-account.ts";
import { FakeSocket } from "./fake-socket.ts";
import { disconnectTestApps } from "./render-app.tsx";

// jsdom has no layout: CodeMirror measures text ranges, so give them empty boxes.
const emptyRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();

// jsdom has no scrolling; the router restores scroll on navigation.
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

afterEach(() => {
	cleanup();
	disconnectTestApps();
	FakeSocket.instances = [];
	clearTabAccount();
	sessionStorage.clear();
});
