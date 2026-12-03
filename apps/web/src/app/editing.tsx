import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

/**
 * How many text editors are open (E10.2, E10.5). While the live connection is down the app
 * waits (controls are inert), except that open editors stay usable so no writing is lost.
 */
const EditingContext = createContext<(delta: 1 | -1) => void>(() => undefined);

export function EditingProvider({ children }: { children: (editing: boolean) => ReactNode }) {
	const [open, setOpen] = useState(0);
	const change = useCallback((delta: 1 | -1) => setOpen((n) => n + delta), []);
	return <EditingContext.Provider value={change}>{children(open > 0)}</EditingContext.Provider>;
}

/** Marks an editor as open while the calling component is mounted. */
export function useOpenEditor(): void {
	const change = useContext(EditingContext);
	useEffect(() => {
		change(1);
		return () => change(-1);
	}, [change]);
}
