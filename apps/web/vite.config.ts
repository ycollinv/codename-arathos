import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const serverUrl = process.env["ARATHOS_SERVER_URL"] ?? "http://localhost:3000";

export default defineConfig({
	plugins: [react()],
	server: {
		port: 5173,
		// Lets other devices (a phone) reach the dev server through `tailscale serve`, which
		// gives this machine a private HTTPS address on *.ts.net.
		allowedHosts: [".ts.net"],
		// In development the API runs separately; in production the server serves this app.
		// `ws` forwards the tab's WebSocket (/api/ws) too.
		proxy: { "/api": { target: serverUrl, ws: true } },
	},
	build: {
		outDir: "dist",
		emptyOutDir: true,
		// The editor's language modes (~560 kB) load only when someone opens an editor;
		// every chunk a reader downloads stays well under 500 kB.
		chunkSizeWarningLimit: 600,
		rolldownOptions: {
			output: {
				// Libraries change less often than app code: separate files stay cached
				// across updates, and no single file grows past Vite's 500 KB warning.
				codeSplitting: {
					groups: [
						{ name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
						{ name: "tanstack", test: /node_modules[\\/]@tanstack[\\/]/ },
						{
							name: "react-aria",
							test: /node_modules[\\/](react-aria-components|react-aria|react-stately|@react-aria|@react-stately|@react-types|@internationalized|@swc)[\\/]/,
						},
						{ name: "i18n", test: /node_modules[\\/](i18next|react-i18next)[\\/]/ },
						{ name: "zod", test: /node_modules[\\/]zod[\\/]/ },
						{
							name: "codemirror-languages",
							test: /node_modules[\\/]@codemirror[\\/]lang-[^\\/]+[\\/]/,
						},
						{
							name: "codemirror",
							test: /node_modules[\\/](@codemirror|codemirror|crelt|style-mod|w3c-keyname)[\\/]/,
						},
						{ name: "lezer", test: /node_modules[\\/]@lezer[\\/]/ },

						{
							name: "markdown",
							test: /node_modules[\\/](unified|remark-[^\\/]+|rehype-[^\\/]+|micromark[^\\/]*|mdast-[^\\/]+|hast-[^\\/]+|unist-[^\\/]+|vfile[^\\/]*|[^\\/]*markdown-table|property-information|decode-named-character-reference|character-entities[^\\/]*|devlop|trough|bail|is-plain-obj|ccount|longest-streak|zwitch|space-separated-tokens|comma-separated-tokens|style-to-js|style-to-object|inline-style-parser|estree-util-[^\\/]+|trim-lines|html-url-attributes)[\\/]/,
						},
					],
				},
			},
		},
	},
});
