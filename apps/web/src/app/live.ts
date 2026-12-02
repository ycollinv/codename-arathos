import { topic, topicSchema } from "@arathos/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { campaignsQuery } from "../lib/campaigns.ts";
import { useTopic } from "./realtime-context.tsx";

/**
 * Keeps a campaign's queries current (E10.1): any change to it, or a fresh snapshot after a
 * reconnect, fetches them again. Returns true once the viewer has lost access (E3.6).
 */
export function useLiveCampaign(campaignId: string): boolean {
	const queryClient = useQueryClient();
	const [revoked, setRevoked] = useState(false);
	const name = topic("campaign", campaignId);
	const refresh = useRefresh(() =>
		queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] }),
	);
	useTopic(topicSchema.safeParse(name).success ? name : undefined, {
		onSnapshot: refresh.onSnapshot,
		onEvent: refresh.now,
		onRevoked: () => {
			setRevoked(true);
			queryClient.removeQueries({ queryKey: ["campaigns", campaignId] });
			void queryClient.invalidateQueries({ queryKey: campaignsQuery.queryKey, exact: true });
		},
	});
	return revoked;
}

/** Keeps my campaign list current: being added, removed or given another role (E3.3–E3.6). */
export function useLiveCampaignList(userId: string | undefined): void {
	const queryClient = useQueryClient();
	const refresh = useRefresh(() =>
		queryClient.invalidateQueries({ queryKey: campaignsQuery.queryKey, exact: true }),
	);
	useTopic(userId === undefined ? undefined : topic("user", userId), {
		onSnapshot: refresh.onSnapshot,
		onEvent: refresh.now,
	});
}

/**
 * The page fetched its data as it opened, so the first snapshot needs nothing; later ones
 * (after a reconnect or a missed event) may follow changes the page never heard about.
 */
function useRefresh(invalidate: () => Promise<void>) {
	const seen = useRef(false);
	return {
		now: () => void invalidate(),
		onSnapshot: () => {
			if (seen.current) void invalidate();
			seen.current = true;
		},
	};
}
