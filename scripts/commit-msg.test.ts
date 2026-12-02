import { describe, expect, test } from "bun:test";
import { checkCommitMessage } from "./commit-msg.ts";

describe("checkCommitMessage", () => {
	test.each([
		"feat: add campaigns",
		"feat(wiki): section locking [E5.6]",
		"fix(server)!: change the session cookie name",
		"chore(deps): update biome",
		"docs: explain the update command\n\nLonger body text.",
		"# a git comment line\nci: cache bun installs",
		"Merge branch 'main' into feat/wiki",
		'Revert "feat: add campaigns"',
		"fixup! feat: add campaigns",
	])("accepts %p", (message) => {
		expect(checkCommitMessage(message)).toEqual({ ok: true });
	});

	test.each([
		"add campaigns",
		"Feat: add campaigns",
		"feature: add campaigns",
		"feat:add campaigns",
		"feat(Wiki): section locking",
		`feat: ${"x".repeat(101)}`,
	])("rejects %p", (message) => {
		const result = checkCommitMessage(message);
		expect(result.ok).toBe(false);
	});

	test("rejects an empty message", () => {
		expect(checkCommitMessage("\n# only comments\n")).toEqual({
			ok: false,
			reason: "The commit message is empty.",
		});
	});
});
