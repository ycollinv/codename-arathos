import { describe, expect, test } from "bun:test";
import { isAbsolute, join, resolve } from "node:path";
import { ConfigError, loadConfig } from "./config.ts";

describe("loadConfig", () => {
	test("uses development defaults when nothing is set", () => {
		const config = loadConfig({});
		expect(config.port).toBe(3000);
		expect(config.host).toBe("0.0.0.0");
		expect(config.logLevel).toBe("info");
		expect(config.version).toBe("dev");
		expect(isAbsolute(config.dataDir)).toBe(true);
		expect(config.databasePath.startsWith(config.dataDir)).toBe(true);
		expect(config.webDistDir.endsWith(join("web", "dist"))).toBe(true);
	});

	test("reads every variable", () => {
		const config = loadConfig({
			HOST: "127.0.0.1",
			PORT: "8080",
			DATA_DIR: "/data",
			WEB_DIST_DIR: "/app/web",
			LOG_LEVEL: "debug",
			APP_VERSION: "1.2.3",
		});
		expect(config).toEqual({
			host: "127.0.0.1",
			port: 8080,
			dataDir: resolve("/data"),
			databasePath: resolve("/data", "arathos.db"),
			webDistDir: resolve("/app/web"),
			logLevel: "debug",
			version: "1.2.3",
		});
	});

	test("names every invalid variable", () => {
		try {
			loadConfig({ PORT: "eighty", LOG_LEVEL: "loud" });
			throw new Error("expected loadConfig to throw");
		} catch (error) {
			expect(error).toBeInstanceOf(ConfigError);
			expect((error as ConfigError).variables.sort()).toEqual(["LOG_LEVEL", "PORT"]);
		}
	});
});
