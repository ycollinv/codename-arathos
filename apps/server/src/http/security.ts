import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "hono/bun";
import type { z } from "zod";
import { AppError } from "./errors.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF protection (story E11.6, ADR 0014): a state-changing request must come from the
 * app's own origin. Browsers send Sec-Fetch-Site or Origin on every such request; a
 * request with neither is not from a browser, so it can't carry a victim's cookie.
 */
export const originCheck: MiddlewareHandler = async (c, next) => {
	if (SAFE_METHODS.has(c.req.method)) return next();

	const site = c.req.header("sec-fetch-site");
	if (site !== undefined) {
		if (site === "same-origin" || site === "none") return next();
		throw new AppError("common.cross_origin");
	}

	const origin = c.req.header("origin");
	if (origin === undefined) return next();
	const host = c.req.header("x-forwarded-host") ?? c.req.header("host");
	if (URL.canParse(origin) && new URL(origin).host === host) return next();
	throw new AppError("common.cross_origin");
};

/**
 * The client's IP address, for rate limits. Behind Tailscale Funnel every request comes
 * from the local proxy, so the first X-Forwarded-For address is used when trusted.
 */
export function clientIp(c: Context, trustProxy: boolean): string {
	if (trustProxy) {
		const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
		if (forwarded) return forwarded;
	}
	try {
		return getConnInfo(c).remote.address ?? "unknown";
	} catch {
		return "unknown";
	}
}

/** The request's JSON body, validated; anything else is `common.validation_failed`. */
export async function readJson<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
	const body: unknown = await c.req.json().catch(() => undefined);
	const parsed = schema.safeParse(body);
	if (!parsed.success) throw new AppError("common.validation_failed");
	return parsed.data;
}
