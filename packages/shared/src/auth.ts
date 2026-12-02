import { z } from "zod";

/** Sign-in sessions last 30 days and are extended on use (story E2.3). */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Invite links are valid for 24 hours (story E1.2, ADR 0014). */
export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * One browser can hold several signed-in accounts; each tab acts as one of them
 * (ADR 0014). Requests name their account in this header, or in this query parameter
 * where no header can be sent (images, the WebSocket).
 */
export const ACCOUNT_HEADER = "x-arathos-account";
export const ACCOUNT_QUERY_PARAM = "as";

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 256;

/** Letters, digits, dot, underscore and hyphen; unique ignoring case. */
export const usernameSchema = z
	.string()
	.trim()
	.min(USERNAME_MIN)
	.max(USERNAME_MAX)
	.regex(/^[A-Za-z0-9._-]+$/);

export const passwordSchema = z.string().min(PASSWORD_MIN).max(PASSWORD_MAX);

/** Sign-in checks nothing but presence, so it never hints at the rules or at who exists. */
export const signInRequestSchema = z.object({
	username: z.string().trim().min(1).max(64),
	password: z.string().min(1).max(PASSWORD_MAX),
});
export type SignInRequest = z.infer<typeof signInRequestSchema>;

export const signUpRequestSchema = z.object({
	username: usernameSchema,
	password: passwordSchema,
});
export type SignUpRequest = z.infer<typeof signUpRequestSchema>;

export const changePasswordRequestSchema = z.object({
	currentPassword: z.string().min(1).max(PASSWORD_MAX),
	newPassword: passwordSchema,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

export const publicUserSchema = z.object({
	id: z.string(),
	username: z.string(),
	isAdmin: z.boolean(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

/** `GET /api/auth/me`, and the answer to sign-in and sign-up. */
export const meResponseSchema = z.object({ user: publicUserSchema });
export type MeResponse = z.infer<typeof meResponseSchema>;

/** `GET /api/auth/accounts`: the accounts signed in in this browser. */
export const accountsResponseSchema = z.object({
	accounts: z.array(publicUserSchema),
	/** The account used most recently, which new tabs start on. */
	lastUsed: z.string().nullable(),
});
export type AccountsResponse = z.infer<typeof accountsResponseSchema>;

export const INVITE_STATUSES = ["pending", "used", "expired", "revoked"] as const;
export const inviteStatusSchema = z.enum(INVITE_STATUSES);
export type InviteStatus = z.infer<typeof inviteStatusSchema>;

/** An invite as the admin sees it. */
export const adminInviteSchema = z.object({
	id: z.string(),
	createdAt: z.number().int(),
	expiresAt: z.number().int(),
	status: inviteStatusSchema,
	usedBy: z.object({ id: z.string(), username: z.string() }).nullable(),
	usedAt: z.number().int().nullable(),
});
export type AdminInvite = z.infer<typeof adminInviteSchema>;

export const listInvitesResponseSchema = z.object({ invites: z.array(adminInviteSchema) });
export type ListInvitesResponse = z.infer<typeof listInvitesResponseSchema>;

/** The token is returned once, at creation; only its hash is stored. */
export const createInviteResponseSchema = z.object({
	invite: adminInviteSchema,
	token: z.string(),
});
export type CreateInviteResponse = z.infer<typeof createInviteResponseSchema>;

/** `GET /api/invites/:token` for a usable invite. */
export const inviteCheckResponseSchema = z.object({ expiresAt: z.number().int() });
export type InviteCheckResponse = z.infer<typeof inviteCheckResponseSchema>;

/** The path of the sign-up page for an invite token. */
export function invitePath(token: string): string {
	return `/invite/${encodeURIComponent(token)}`;
}
