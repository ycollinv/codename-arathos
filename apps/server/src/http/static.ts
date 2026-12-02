import { extname, join, normalize } from "node:path";
import type { MiddlewareHandler } from "hono";

/**
 * Serves the built single-page app. Files that exist are served as they are; any
 * other GET without a file extension gets index.html, so client-side routes such as
 * /wiki/123 load the app. API paths are always left to the API.
 */
export function serveWebApp(distDir: string): MiddlewareHandler {
	const root = normalize(distDir);
	return async (c, next) => {
		if (c.req.method !== "GET" && c.req.method !== "HEAD") return next();
		if (c.req.path === "/api" || c.req.path.startsWith("/api/")) return next();

		const path = normalize(join(root, decodeURIComponent(c.req.path)));
		if (!path.startsWith(root)) return next();

		const file = Bun.file(path);
		if (extname(path) !== "" && (await file.exists())) {
			const immutable = c.req.path.startsWith("/assets/");
			c.header("Cache-Control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
			return c.body(await file.arrayBuffer(), 200, { "Content-Type": file.type });
		}
		if (extname(path) !== "") return next();

		const index = Bun.file(join(root, "index.html"));
		if (!(await index.exists())) return next();
		c.header("Cache-Control", "no-cache");
		return c.html(await index.text());
	};
}
