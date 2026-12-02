import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const serverUrl = process.env["ARATHOS_SERVER_URL"] ?? "http://localhost:3000";

export default defineConfig({
	plugins: [react()],
	server: {
		port: 5173,
		// In development the API runs separately; in production the server serves this app.
		proxy: { "/api": serverUrl },
	},
	build: {
		outDir: "dist",
		emptyOutDir: true,
	},
});
