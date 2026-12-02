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
					],
				},
			},
		},
	},
});
