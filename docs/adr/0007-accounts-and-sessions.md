# 0007. Invite-only accounts with server-side sessions

- Status: Accepted
- Date: 2026-12-02
- Stories: E1, E2, E11.6

## Context

Every participant has an account; there are no guests and no public sign-up. The app must
run at no cost, so there is no email service.

## Decision

- Username and password, hashed with argon2id; minimum 10 characters.
- Server-side sessions in HTTP-only cookies, lasting 30 days.
- Accounts are created only from single-use invite links with an expiry.
- The first admin is created from an environment variable or a CLI command on first start.
- Password resets are one-time links the admin hands over; no email.
- Rate limiting on sign-in and CSRF protection on state-changing requests.

## Consequences

No third-party identity provider and nothing to pay for. The admin is in the loop for
invites and resets, which suits a group of friends.
