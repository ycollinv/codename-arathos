import { expect, test } from "bun:test";
import { startupMessage } from "./startup.ts";

test("startup message uses the shared app label", () => {
	expect(startupMessage("1.2.3")).toStartWith("Arathos 1.2.3 server");
});
