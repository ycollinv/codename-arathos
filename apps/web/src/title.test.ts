import { expect, test } from "vitest";
import { documentTitle } from "./title.ts";

test("document title uses the shared app label", () => {
	expect(documentTitle("1.2.3")).toBe("Arathos 1.2.3");
});
