# 0014. Accounts and web security details

- Status: Proposed (accepted when the milestone 1.3 pull request merges)
- Date: 2026-12-02
- Stories: E1.1, E1.2, E2.1–E2.5, E11.6
- Refines: [0007](0007-accounts-and-sessions.md); amends one point of [0013](0013-server-and-web-conventions.md)

## Context

ADR 0007 fixes the approach (argon2id, server-side sessions in HTTP-only cookies,
invite-only accounts). Milestone 1.3 needed the details the spec leaves open. Yannik chose
the first four on 2026-12-02; the rest are defaults proposed with the pull request.

## Decision

**Chosen by Yannik**

| Topic         | Decision                                                                                                                                                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First admin   | `ADMIN_USERNAME` and `ADMIN_PASSWORD` on start, ignored once an admin exists; also `bun run create-admin <username>`, which asks for the password                                                                                                                                                                  |
| CSRF          | The session cookie is `SameSite=Lax`. Writes (anything but GET, HEAD, OPTIONS) are refused with `common.cross_origin` unless `Sec-Fetch-Site` is `same-origin` or `none`, or, without it, `Origin` matches the request's host. Requests with neither header aren't from a browser and are allowed. No CSRF tokens. |
| Rate limits   | 5 failed sign-ins per username and 20 per IP address, per 15 minutes, in memory. Invalid invite tokens count against the IP limit. Limited requests get `common.rate_limited` (429).                                                                                                                               |
| Invite expiry | Always 24 hours                                                                                                                                                                                                                                                                                                    |

**Several accounts per browser** (asked for by Yannik on 2026-12-02; design chosen by him)

One browser can be signed in to several accounts, and each tab acts as one of them, so
the admin and a player can be open side by side.

- Each account has its own HTTP-only session cookie, `arathos_session_<userId>`; the
  server reads them as a map of user id → session. A token found under another account's
  name is refused.
- Each request names its account in the `x-arathos-account` header, or the `as` query
  parameter where no header can be sent (images, the WebSocket). Without either, the
  last-used account (`arathos_last_account` cookie) answers. A request naming an account
  the browser isn't signed in to is refused; it is never answered as another account.
- The web app keeps each tab's account id in `sessionStorage`; tokens never leave the
  HTTP-only cookies. A new tab starts on the last-used account.
- Signing in or signing up adds an account and switches only that tab; signing in again
  as an account already held replaces its session. Signing out ends only the tab's account.
- `GET /api/auth/accounts` lists the browser's accounts; sign-in offers "Continue as …"
  for them, and the header menu switches account, adds one or signs out.
- After any "not signed in" or "no access" answer, and when a tab regains focus, the app
  re-checks who the tab is and runs the route guards again.

**Proposed defaults**

- Usernames are 3–32 characters (letters, digits, `.`, `_`, `-`), unique ignoring case; the
  chosen spelling is kept for display.
- Passwords are 10–256 characters; the upper bound keeps argon2id hashing cheap to refuse.
- Session and invite tokens are 256 random bits (base64url). Only their SHA-256 hash is
  stored; the session's primary key is that hash.
- Session cookies are HTTP-only, Secure, `SameSite=Lax`, `Path=/`, 30 days.
  Sessions are extended on use at most once an hour, and the cookie is re-sent then.
- An unknown username is checked against a throwaway hash, so sign-in takes the same time
  whether or not the account exists.
- Client IP is the first `X-Forwarded-For` address when `TRUST_PROXY=true` (the default,
  for Tailscale Funnel), otherwise the socket address.
- Admin pages answer `common.forbidden` to non-admins; the web app shows them a 404.
- Invite tokens never reach the logs: request paths are logged as `/api/invites/:token`, and
  browser navigation as `/invite/:token`.
- **Amends ADR 0013:** `POST /api/logs` now needs a session but has no rate limit of its
  own. Only invited users can reach it, and batches are capped at 100 entries and 64 KB. A
  limit can be added if abuse ever shows in the logs.

## Consequences

Accounts need no external service. Every API call carries the tab's account id; links
that open in a new tab without it start on the last-used account. Rate limits reset when the server restarts, which is
acceptable at this scale. Running without a proxy in front, `TRUST_PROXY` must be set to
`false`, or the IP limit can be bypassed with a forged header (the per-account limit still
holds).
