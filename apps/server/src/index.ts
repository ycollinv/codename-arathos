import { startupMessage } from "./startup.ts";

console.info(startupMessage(process.env["APP_VERSION"] ?? ""));
