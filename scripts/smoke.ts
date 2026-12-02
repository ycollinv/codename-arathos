/**
 * Checks a running Arathos end to end over HTTP: health, the web app, sign-in, a
 * signed-in request and a backup download. CI runs it against the built Docker image
 * before publishing it (ADR 0017).
 *
 *   SMOKE_USERNAME=admin SMOKE_PASSWORD=… bun scripts/smoke.ts http://localhost:3000
 */

export interface SmokeOptions {
	baseUrl: string;
	username: string;
	password: string;
	fetch?: typeof fetch;
	/** How long to wait for the server to answer at all. */
	waitMs?: number;
}

export async function smokeTest(options: SmokeOptions): Promise<string[]> {
	const doFetch = options.fetch ?? fetch;
	const url = (path: string) => new URL(path, options.baseUrl);
	const passed: string[] = [];
	const check = (ok: boolean, what: string) => {
		if (!ok) throw new Error(`smoke test failed: ${what}`);
		passed.push(what);
	};

	const deadline = Date.now() + (options.waitMs ?? 30_000);
	let health: Response | undefined;
	while (health === undefined) {
		try {
			health = await doFetch(url("/api/health"));
		} catch (error) {
			if (Date.now() > deadline) throw error;
			await Bun.sleep(500);
		}
	}
	const body = (await health.json()) as { status?: string };
	check(health.ok && body.status === "ok", "health answers ok");

	const page = await doFetch(url("/wiki/some-page"));
	check(page.ok && (await page.text()).includes('<div id="root">'), "the web app is served");

	const signIn = await doFetch(url("/api/auth/sign-in"), {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ username: options.username, password: options.password }),
	});
	const cookie = signIn.headers.getSetCookie()[0]?.split(";")[0];
	check(signIn.ok && cookie !== undefined, "the admin can sign in");

	const headers = { cookie: cookie ?? "" };
	const me = await doFetch(url("/api/auth/me"), { headers });
	check(me.ok, "a signed-in request works");

	const backup = await doFetch(url("/api/admin/backup"), { headers });
	check(backup.ok && (await backup.arrayBuffer()).byteLength > 0, "a backup downloads");
	return passed;
}

if (import.meta.main) {
	const baseUrl = process.argv[2] ?? "http://localhost:3000";
	const passed = await smokeTest({
		baseUrl,
		username: process.env["SMOKE_USERNAME"] ?? "",
		password: process.env["SMOKE_PASSWORD"] ?? "",
	});
	for (const what of passed) console.info(`✓ ${what}`);
}
