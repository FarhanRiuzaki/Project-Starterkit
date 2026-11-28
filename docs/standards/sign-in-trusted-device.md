# Sign-in standard: trusted device (account → one-time code)

Status: standard, owner decision 2026-11-26 (DEC-065). Applies to every app built on this starter kit.

## Why

People sign in many times a day and switch between accounts (an admin account and a test account). Typing the
password every time is friction that buys nothing on a browser that has already proven itself. After the first full
sign-in, the next ones on the same browser are **account → one-time code**, with a clear way to change account. The app
keeps **two factors**, so the password is skipped only where the device itself is the second factor.

## The flow

| Case | Steps |
|---|---|
| First sign-in, registration, two-factor enrolment | Email, username or NIP → password (local or directory) → one-time code (enrol if needed) → "Trust this device" (on by default) |
| Trusted browser, remembered account | Pick the account (or type its email, username or NIP) → one-time code |
| Trusted browser, **another account** ("Use another account") | Account → password → one-time code → may be trusted too |
| New browser, expired or revoked trust, cleared cookies | Full flow: account → password → one-time code |
| Account inactive, password expired, two-factor not enrolled, any existing guard | Full flow, or refused exactly as today; no guard is skipped |

The account step answers the same way for an unknown account, a known account without trust on this browser and an
inactive account: no user enumeration.

## Sign-in page

- When the browser holds trust for one or more accounts (at most 5), the first screen lists them (name and the
  identifier the app already shows) with one press to continue to the one-time code.
- **Use another account**: always visible; goes to an empty account field and the normal flow.
- **Forget on this device**: per remembered account; revokes that device's trust (logged).
- Keyboard and screen-reader friendly; the sign-in look stays the app's own.

## Security model

- Factor 1: possession of the trusted device (its token). Factor 2: the one-time code. The password is the first factor
  on any device that is not trusted.
- Device token: random, at least 256 bits; the browser gets it in a cookie `HttpOnly`, `Secure` (when served over TLS),
  `SameSite=Strict`, `Path=/`. The database keeps only its hash, with user, created, last used, expiry, user-agent
  label and created IP.
- Lifetime: 30 days sliding, absolute cap 90 days; at most 5 trusted devices per user (oldest evicted).
- A token is bound to one user: a cookie for another account gives the full flow.
- Code attempts on the short path count toward the same rate limits and backoff as the full flow.
- Revoked automatically on a password change or reset, two-factor turned off or re-enrolled, and deactivation. The user
  revokes their own devices from their account security page; an admin revokes a person's devices from the user page.
- Every trust created, used and revoked is written to the sign-in log (actor, device label, IP).
- Admin and Superadmin accounts follow the same rules unless the app has a stricter policy for them, which then wins.
- Directory (LDAP) accounts: the app keeps no password hash for them, so nothing a trust is bound to changes when the
  directory password changes or the account is disabled in the directory. Their trust therefore lasts 12 hours at most
  from when it was made (no slide past it), against 30 days sliding and 90 days for an account with its own password
  (`TRUST_LDAP_CAP_HOURS` in `apps/api/src/modules/auth/devices.ts`). Within those 12 hours a directory change still
  doesn't reach a live trust; deactivating the account in the app ends it at once.

## Tests every implementation carries

Full sign-in with trust → sign out → account → one-time code only; another account on the same browser → full flow;
revoked or expired trust → full flow; forget on this device; a password change revokes all; code backoff still applies
on the short path; no enumeration on the account step.
