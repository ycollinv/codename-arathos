import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { clearTabAccount } from "../lib/tab-account.ts";
import { FakeSocket } from "./fake-socket.ts";

// jsdom has no scrolling; the router restores scroll on navigation.
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

afterEach(() => {
	cleanup();
	FakeSocket.instances = [];
	clearTabAccount();
	sessionStorage.clear();
});
