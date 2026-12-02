import { afterEach, describe, expect, test, vi } from "vitest";
import { clearTabAccount, getTabAccount, setTabAccount } from "./tab-account.ts";

afterEach(() => vi.restoreAllMocks());

describe("tab account", () => {
	test("is kept in this tab's sessionStorage", () => {
		setTabAccount("u1");
		expect(sessionStorage.getItem("arathos.account")).toBe("u1");
		expect(getTabAccount()).toBe("u1");
		clearTabAccount();
		expect(getTabAccount()).toBeUndefined();
	});

	test("falls back to memory when storage is refused", () => {
		const refuse = () => {
			throw new DOMException("denied", "SecurityError");
		};
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
		vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
		setTabAccount("u2");
		expect(getTabAccount()).toBe("u2");
		clearTabAccount();
		expect(getTabAccount()).toBeUndefined();
	});
});
