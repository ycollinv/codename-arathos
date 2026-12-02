import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// jsdom has no scrolling; the router restores scroll on navigation.
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

afterEach(() => cleanup());
