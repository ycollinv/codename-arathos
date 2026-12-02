import { createContext, useContext } from "react";
import type { ClientLogger } from "../lib/logger.ts";

export const LoggerContext = createContext<ClientLogger | null>(null);

export function useLogger(): ClientLogger {
	const logger = useContext(LoggerContext);
	if (logger === null) throw new Error("useLogger needs a LoggerContext provider");
	return logger;
}
