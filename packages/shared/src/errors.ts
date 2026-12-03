import { z } from "zod";
import { correlationIdSchema } from "./correlation.ts";

/**
 * Every error the server can return, as a code. The server never sends sentences;
 * the web app translates each code with the i18next key `errors.<code>`.
 * Codes are namespaced per feature, e.g. `wiki.section.locked`.
 */
export const ERROR_CODES = [
	"common.internal",
	"common.not_found",
	"common.validation_failed",
	"common.payload_too_large",
	"common.forbidden",
	"common.cross_origin",
	"common.rate_limited",
	"common.conflict",
	"protocol.version_mismatch",
	"protocol.invalid_message",
	"protocol.unknown_command",
	"auth.unauthenticated",
	"auth.invalid_credentials",
	"auth.username_taken",
	"auth.wrong_password",
	"invite.not_found",
	"invite.expired",
	"invite.used",
	"invite.revoked",
	"invite.not_pending",
	"admin.cannot_disable_admin",
	"reset.not_found",
	"reset.expired",
	"reset.used",
	"backup.invalid",
	"backup.too_new",
	"backup.session_live",
	"campaign.already_member",
	"campaign.last_dm",
	"campaign.cannot_change_own_role",
	"campaign.cannot_remove_self",
	"page.title_taken",
	"page.already_in_campaign",
	"page.last_campaign",
	"page.not_hidden",
	"page.home_not_allowed",
	"page.share_not_allowed",
	"page.header_follows_page",
	"section.locked",
	"section.not_locked",
	"image.unsupported",
	"session.already_live",
	"session.not_live",
	"session.invalid_code",
	"session.not_member",
	"widget.too_many",
	"widget.no_player_controls",
	"scene.too_many",
	"widget.pinned",
	"widget.full",
	"command.conflict",
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Body of every error response from the HTTP API. */
export const errorResponseSchema = z.object({
	error: z.object({
		code: errorCodeSchema,
		correlationId: correlationIdSchema,
	}),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
