import { ERROR_CODES } from "@arathos/shared";
import { describe, expect, test } from "vitest";
import type { ClientErrorCode } from "../lib/api.ts";
import { createI18n } from "./i18n.ts";

const CLIENT_CODES: ClientErrorCode[] = ["client.network", "client.bad_response"];

describe("translations", () => {
	const i18n = createI18n();

	test.each([...ERROR_CODES, ...CLIENT_CODES])("error code %s has an English message", (code) => {
		const key = `errors.${code}`;
		expect(i18n.exists(key)).toBe(true);
		expect(i18n.t(key)).not.toBe(key);
	});

	test("interpolates values", () => {
		expect(i18n.t("home.serverVersion", { version: "1.2.3" })).toBe("Server version 1.2.3");
	});
});
