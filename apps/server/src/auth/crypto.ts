/** A random 256-bit token, URL-safe; used for session cookies and invite links. */
export function newToken(): string {
	return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

/** Tokens are stored only as their SHA-256 hash (story E1.2). */
export function hashToken(token: string): string {
	return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

/** argon2id, as the spec requires (story E2.1). */
export function hashPassword(password: string): Promise<string> {
	return Bun.password.hash(password, { algorithm: "argon2id" });
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
	return Bun.password.verify(password, hash);
}

let dummyHash: Promise<string> | undefined;

/**
 * Checks a password against a throwaway hash, so a sign-in for an unknown username takes
 * as long as one for a real account and timing doesn't reveal who exists.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
	dummyHash ??= hashPassword("this is not anyone's password");
	await verifyPassword(password, await dummyHash);
	return false;
}

/** The form usernames are compared in: unique ignoring case. */
export function usernameKey(username: string): string {
	return username.trim().toLowerCase();
}
