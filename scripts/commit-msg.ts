/**
 * Conventional Commits check, run by lefthook on every commit message.
 * Usage: bun scripts/commit-msg.ts <path-to-commit-message-file>
 */

export const COMMIT_TYPES = [
	"build",
	"chore",
	"ci",
	"docs",
	"feat",
	"fix",
	"perf",
	"refactor",
	"revert",
	"style",
	"test",
] as const;

const HEADER = new RegExp(`^(${COMMIT_TYPES.join("|")})(\\([a-z0-9-]+\\))?!?: \\S.{0,99}$`);

/** Commits git writes itself; they are accepted as they are. */
const GENERATED = /^(Merge |Revert "|fixup! |squash! |amend! )/;

export type CheckResult = { ok: true } | { ok: false; reason: string };

export function checkCommitMessage(message: string): CheckResult {
	const header =
		message
			.split("\n")
			.map((line) => line.trimEnd())
			.find((line) => line !== "" && !line.startsWith("#")) ?? "";

	if (header === "") return { ok: false, reason: "The commit message is empty." };
	if (GENERATED.test(header)) return { ok: true };
	if (HEADER.test(header)) return { ok: true };

	return {
		ok: false,
		reason: [
			`"${header}" is not a Conventional Commits header.`,
			"Expected: <type>(<optional scope>): <summary>, at most 100 characters after the colon.",
			`Types: ${COMMIT_TYPES.join(", ")}.`,
			"Example: feat(wiki): section locking [E5.6]",
		].join("\n"),
	};
}

if (import.meta.main) {
	const path = process.argv[2];
	if (path === undefined) {
		console.error("Usage: bun scripts/commit-msg.ts <commit-message-file>");
		process.exit(2);
	}
	const result = checkCommitMessage(await Bun.file(path).text());
	if (!result.ok) {
		console.error(result.reason);
		process.exit(1);
	}
}
