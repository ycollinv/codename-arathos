import {
	CLOSE_CODE_CHANGED,
	CLOSE_DISPLAY_REMOVED,
	CLOSE_SESSION_ENDED,
	DISPLAY_VIEW,
	ROOM_CODE_ALPHABET,
	ROOM_CODE_LENGTH,
	roomCodeSchema,
	SESSION_CHANGED,
	type SessionView,
	topic,
} from "@arathos/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { CampaignService } from "../campaigns/service.ts";
import type { Db } from "../db/client.ts";
import { liveSessions, sessionMembers, users } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";

/** What sessions need from the live connection layer. */
export interface SessionRealtime {
	publish(topic: string, type: string, payload?: unknown): void;
	onPresenceChange(listener: (userId: string) => void): void;
	isUserConnected(userId: string): boolean;
}

/** A display's open socket (no account; ADR 0026). */
export interface DisplaySocket {
	send(message: unknown): void;
	close(code: number, reason: string): void;
}

interface Display {
	campaignId: string;
	number: number;
	sockets: Set<DisplaySocket>;
}

export interface SessionServiceDeps {
	db: Db;
	logger: Logger;
	campaigns: CampaignService;
	realtime: SessionRealtime;
	now?: () => number;
	/** A random integer below `max` (tests make codes predictable). */
	randomInt?: (max: number) => number;
}

/**
 * Live sessions (E7, ADR 0026). A campaign has at most one; its room code lets displays
 * (no account) and members (signed in, already in the campaign) connect. Sessions and
 * attendance are in the database; display connections are in memory. Every change is
 * announced on the campaign's topic without content: clients fetch their own view.
 */
export class SessionService {
	private readonly displays = new Map<string, Display>();
	private readonly nextNumber = new Map<string, number>();
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly campaigns: CampaignService;
	private readonly realtime: SessionRealtime;
	private readonly now: () => number;
	private readonly randomInt: (max: number) => number;
	/** What displays show; widgets supply it (ADR 0027). */
	private displayContent: (campaignId: string) => object = () => ({ widgets: [], layout: [] });

	constructor(deps: SessionServiceDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.campaigns = deps.campaigns;
		this.realtime = deps.realtime;
		this.now = deps.now ?? Date.now;
		this.randomInt = deps.randomInt ?? uniformRandomInt;
		this.realtime.onPresenceChange((userId) => {
			for (const { campaignId } of this.db
				.select({ campaignId: sessionMembers.campaignId })
				.from(sessionMembers)
				.where(eq(sessionMembers.userId, userId))
				.all()) {
				this.changed(campaignId);
			}
		});
	}

	isLive(campaignId: string): boolean {
		return this.session(campaignId) !== undefined;
	}

	/** Whether this member joined the campaign's running session (E8.1). */
	isAtTable(campaignId: string, userId: string): boolean {
		if (!this.isLive(campaignId)) return false;
		return (
			this.db
				.select({ userId: sessionMembers.userId })
				.from(sessionMembers)
				.where(and(eq(sessionMembers.campaignId, campaignId), eq(sessionMembers.userId, userId)))
				.get() !== undefined
		);
	}

	isAnyLive(): boolean {
		return this.db.select({ id: liveSessions.campaignId }).from(liveSessions).get() !== undefined;
	}

	/** The session as this member may see it: DMs see the code and who is there. */
	view(campaignId: string, userId: string): SessionView {
		const role = this.campaigns.roleOf(campaignId, userId);
		if (role === undefined) throw new AppError("common.not_found");
		const session = this.session(campaignId);
		const attendance = this.db
			.select({ userId: sessionMembers.userId, username: users.username })
			.from(sessionMembers)
			.innerJoin(users, eq(users.id, sessionMembers.userId))
			.where(eq(sessionMembers.campaignId, campaignId))
			.all()
			// Someone removed from the campaign is no longer at the table.
			.filter((member) => this.campaigns.roleOf(campaignId, member.userId) !== undefined);
		if (role === "player") {
			return {
				role,
				live: session !== undefined,
				joined: attendance.some((member) => member.userId === userId),
			};
		}
		return {
			role,
			live: session !== undefined,
			code: session?.code ?? null,
			members: attendance
				.map((member) => ({
					...member,
					presence: this.realtime.isUserConnected(member.userId)
						? ("connected" as const)
						: ("away" as const),
				}))
				.sort((a, b) => a.username.localeCompare(b.username)),
			displays: [...this.displays]
				.filter(([, display]) => display.campaignId === campaignId)
				.map(([id, display]) => ({
					id,
					number: display.number,
					presence: display.sockets.size > 0 ? ("connected" as const) : ("away" as const),
				}))
				.sort((a, b) => a.number - b.number),
		};
	}

	/** A DM starts the campaign's session; one at a time (E7.1). */
	start(campaignId: string, userId: string): { code: string } {
		this.campaigns.requireDm(campaignId, userId);
		if (this.isLive(campaignId)) throw new AppError("session.already_live");
		const code = this.newCode();
		this.db
			.insert(liveSessions)
			.values({ campaignId, code, startedBy: userId, startedAt: this.now() })
			.run();
		this.logger.info({ campaignId }, "session.started");
		this.changed(campaignId);
		return { code };
	}

	/** A new code; the old one stops at once and displays must be given the new one (E7.6). */
	regenerate(campaignId: string, userId: string): { code: string } {
		this.campaigns.requireDm(campaignId, userId);
		if (!this.isLive(campaignId)) throw new AppError("session.not_live");
		const code = this.newCode();
		this.db.update(liveSessions).set({ code }).where(eq(liveSessions.campaignId, campaignId)).run();
		this.dropDisplays(campaignId, CLOSE_CODE_CHANGED);
		this.logger.info({ campaignId }, "session.code_regenerated");
		this.changed(campaignId);
		return { code };
	}

	/** Ends the session: displays and players are released; game state stays (E7.7). */
	end(campaignId: string, userId: string): void {
		this.campaigns.requireDm(campaignId, userId);
		if (!this.isLive(campaignId)) throw new AppError("session.not_live");
		this.db.delete(liveSessions).where(eq(liveSessions.campaignId, campaignId)).run();
		this.dropDisplays(campaignId, CLOSE_SESSION_ENDED);
		this.nextNumber.delete(campaignId);
		this.logger.info({ campaignId }, "session.ended");
		this.changed(campaignId);
	}

	/**
	 * A member joins with the code (E7.3). Non-members are refused; joining never adds
	 * anyone to a campaign. Wrong codes count towards the caller's rate limits.
	 */
	join(userId: string, code: string): { campaignId: string } {
		const session = this.byCode(code);
		if (session === undefined) throw new AppError("session.invalid_code");
		if (this.campaigns.roleOf(session.campaignId, userId) === undefined)
			throw new AppError("session.not_member");
		this.db
			.insert(sessionMembers)
			.values({ campaignId: session.campaignId, userId, joinedAt: this.now() })
			.onConflictDoNothing()
			.run();
		this.logger.info({ campaignId: session.campaignId }, "session.joined");
		this.changed(session.campaignId);
		return { campaignId: session.campaignId };
	}

	/** Takes a member out of the session; their membership stays (E7.5). */
	removeMember(campaignId: string, userId: string, targetUserId: string): void {
		this.campaigns.requireDm(campaignId, userId);
		this.db
			.delete(sessionMembers)
			.where(
				and(eq(sessionMembers.campaignId, campaignId), eq(sessionMembers.userId, targetUserId)),
			)
			.run();
		this.logger.info({ campaignId, targetUserId }, "session.member_removed");
		this.changed(campaignId);
	}

	/** Disconnects a display; it goes back to the code prompt (E7.5). */
	removeDisplay(campaignId: string, userId: string, displayId: string): void {
		this.campaigns.requireDm(campaignId, userId);
		const display = this.displays.get(displayId);
		if (display === undefined || display.campaignId !== campaignId)
			throw new AppError("common.not_found");
		for (const socket of display.sockets) socket.close(CLOSE_DISPLAY_REMOVED, "removed");
		this.displays.delete(displayId);
		this.logger.info({ campaignId, displayId }, "session.display_removed");
		this.changed(campaignId);
	}

	/** Sets what displays show (E8.6); the widget service supplies it. */
	setDisplayContent(content: (campaignId: string) => object): void {
		this.displayContent = content;
	}

	/** Sends every connected display of the campaign its view again (E8.6). */
	refreshDisplays(campaignId: string): void {
		let message: object | undefined;
		for (const display of this.displays.values()) {
			if (display.campaignId !== campaignId) continue;
			message ??= { type: DISPLAY_VIEW, ...this.displayContent(campaignId) };
			for (const socket of display.sockets) socket.send(message);
		}
	}

	/** Whether a code belongs to a live session; displays check before connecting. */
	isValidCode(code: string): boolean {
		return this.byCode(code) !== undefined;
	}

	/**
	 * A display connects with the code. Its id (kept by the display) lets it come back as
	 * the same display after a reload. It receives only display view content.
	 */
	connectDisplay(code: string, displayId: string, socket: DisplaySocket): void {
		const session = this.byCode(code);
		if (session === undefined) {
			socket.close(CLOSE_SESSION_ENDED, "invalid code");
			return;
		}
		let display = this.displays.get(displayId);
		if (display !== undefined && display.campaignId !== session.campaignId) {
			// The same screen, now given another campaign's code.
			for (const old of display.sockets) old.close(CLOSE_SESSION_ENDED, "moved");
			this.displays.delete(displayId);
			this.changed(display.campaignId);
			display = undefined;
		}
		if (display === undefined) {
			const number = (this.nextNumber.get(session.campaignId) ?? 0) + 1;
			this.nextNumber.set(session.campaignId, number);
			display = { campaignId: session.campaignId, number, sockets: new Set() };
			this.displays.set(displayId, display);
		}
		display.sockets.add(socket);
		socket.send({ type: "display.ready" });
		socket.send({ type: DISPLAY_VIEW, ...this.displayContent(session.campaignId) });
		this.logger.info({ campaignId: session.campaignId, displayId }, "session.display_connected");
		this.changed(session.campaignId);
	}

	disconnectDisplay(displayId: string, socket: DisplaySocket): void {
		const display = this.displays.get(displayId);
		if (display === undefined || !display.sockets.delete(socket)) return;
		this.logger.info({ campaignId: display.campaignId, displayId }, "session.display_away");
		this.changed(display.campaignId);
	}

	private dropDisplays(campaignId: string, code: number): void {
		for (const [id, display] of this.displays) {
			if (display.campaignId !== campaignId) continue;
			for (const socket of display.sockets) socket.close(code, "session changed");
			this.displays.delete(id);
		}
	}

	/** The campaign whose session runs under this code, if any. */
	campaignOfCode(code: string): string | undefined {
		return this.byCode(code)?.campaignId;
	}

	/** The live session's room code, or null (E9.1). */
	codeOf(campaignId: string): string | null {
		return this.session(campaignId)?.code ?? null;
	}

	private session(campaignId: string) {
		return this.db.select().from(liveSessions).where(eq(liveSessions.campaignId, campaignId)).get();
	}

	private byCode(code: string) {
		const parsed = roomCodeSchema.safeParse(code);
		if (!parsed.success) return undefined;
		return this.db.select().from(liveSessions).where(eq(liveSessions.code, parsed.data)).get();
	}

	private newCode(): string {
		for (;;) {
			let code = "";
			for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
				code += ROOM_CODE_ALPHABET[this.randomInt(ROOM_CODE_ALPHABET.length)];
			}
			const taken = this.db
				.select({ id: liveSessions.campaignId })
				.from(liveSessions)
				.where(inArray(liveSessions.code, [code]))
				.get();
			if (taken === undefined) return code;
		}
	}

	private changed(campaignId: string): void {
		this.realtime.publish(topic("campaign", campaignId), SESSION_CHANGED, {});
	}
}

/**
 * A uniform random integer below `max` from the secure source. Values from the uneven
 * top of the range are drawn again, so no character is likelier than another.
 */
export function uniformRandomInt(max: number): number {
	const limit = 2 ** 32 - (2 ** 32 % max);
	for (;;) {
		const value = crypto.getRandomValues(new Uint32Array(1))[0] ?? limit;
		if (value < limit) return value % max;
	}
}
