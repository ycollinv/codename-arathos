import type { ErrorCode } from "@arathos/shared";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** HTTP status for each error code. */
export const ERROR_STATUS = {
	"common.internal": 500,
	"common.not_found": 404,
	"common.validation_failed": 400,
	"common.payload_too_large": 413,
	"common.forbidden": 403,
	"common.cross_origin": 403,
	"common.rate_limited": 429,
	"common.conflict": 409,
	"protocol.version_mismatch": 400,
	"protocol.invalid_message": 400,
	"protocol.unknown_command": 400,
	"auth.unauthenticated": 401,
	"auth.invalid_credentials": 401,
	"auth.username_taken": 409,
	"auth.wrong_password": 400,
	"invite.not_found": 404,
	"invite.expired": 410,
	"invite.used": 410,
	"invite.revoked": 410,
	"invite.not_pending": 409,
	"admin.cannot_disable_admin": 409,
	"reset.not_found": 404,
	"reset.expired": 410,
	"reset.used": 410,
	"backup.invalid": 400,
	"backup.too_new": 400,
	"backup.session_live": 409,
	"campaign.already_member": 409,
	"campaign.last_dm": 409,
	"campaign.cannot_change_own_role": 409,
	"campaign.cannot_remove_self": 409,
	"page.title_taken": 409,
	"page.already_in_campaign": 409,
	"page.last_campaign": 409,
	"page.not_hidden": 409,
	"page.home_not_allowed": 400,
	"page.share_not_allowed": 400,
	"page.header_follows_page": 400,
	"section.locked": 409,
	"section.not_locked": 409,
	"image.unsupported": 415,
	"session.already_live": 409,
	"session.not_live": 409,
	"session.invalid_code": 404,
	"session.not_member": 403,
	"widget.too_many": 409,
	"widget.no_player_controls": 400,
	"scene.too_many": 409,
	"widget.pinned": 409,
	"widget.full": 409,
	"command.conflict": 409,
} as const satisfies Record<ErrorCode, ContentfulStatusCode>;

/** Throw this from a route to answer with an error code; never with a sentence. */
export class AppError extends Error {
	override name = "AppError";
	constructor(readonly code: ErrorCode) {
		super(code);
	}

	get status(): ContentfulStatusCode {
		return ERROR_STATUS[this.code];
	}
}
