# SMTP and administrator invitations

Configure these values in the **backend production environment** (or in an untracked `backend/.env` for local development). Do not put SMTP credentials in frontend variables, commit them, or send them to the browser.

| Variable | Purpose | Example |
| --- | --- | --- |
| `SMTP_HOST` | SMTP server hostname | `smtp.example.org` |
| `SMTP_PORT` | SMTP port; defaults to `587` | `587` |
| `SMTP_SECURE` | Use implicit TLS; use `true` for port 465 and normally `false` for 587 | `false` |
| `SMTP_USER` | SMTP authentication username | `library-mailbox@example.org` |
| `SMTP_PASS` | SMTP password or provider-issued app password | Set through the hosting provider's secret manager |
| `SMTP_FROM` | Verified sender email address allowed by the provider | `library-mailbox@example.org` |
| `SMTP_FROM_NAME` | Sender name shown to recipients | `Hope Haven Library` |
| `FRONTEND_URL` | Actual frontend origin used to construct password-setup links and allowed for backend CORS | `https://library.example.org` |
| `ADMIN_INVITATION_TTL_MINUTES` | Single-use invitation and administrator password-setup lifetime, 5–10080 minutes; defaults to 1440 | `1440` |

For local development, set `FRONTEND_URL` to the actual frontend address printed by Vite (this repository currently uses port 5173). If an invite must be opened on another device during development, use a LAN-reachable frontend address instead of that device's own `localhost`. For production, set it to the real deployed frontend origin; do not use a localhost address or a guessed domain. `FRONTEND_URL` is required when generating a link. Newly generated links put the token in the URL fragment so it is not sent in frontend HTTP requests or access logs; the setup page posts it to the backend for validation.

Existing databases must run `npm run db:admin-invitation-management` from `backend/` once before deploying the invitation status/revocation endpoints. The migration adds the nullable `revoked_at` timestamp and is safe to rerun. Fresh databases receive the column from `database/schema.sql`.

The browser uses `VITE_API_URL` as the backend API base during the frontend build (for example, `https://api.example.org/api` in production). Set it in the frontend build environment to the actual deployed API URL. A separate backend `BACKEND_URL` is not needed to build invitation links; links point to the frontend, and frontend API traffic is configured with `VITE_API_URL`.

Use the SMTP credentials and TLS settings supplied by your mail provider. For providers that require app passwords, generate one specifically for this application. Configure values in the hosting platform's backend environment/secret settings, then restart or redeploy the backend. The backend loads local `backend/.env` and repository-root `.env` files for development, without overriding variables already set by the hosting environment.

After deployment, sign in as Super Admin and use **Test email delivery** on Admin Management. The test is sent to the email address on the signed-in Super Admin account. A successful response means the SMTP server accepted the test message; it does not guarantee that the recipient's provider placed it in the inbox rather than spam.

When SMTP is unavailable, choose **Create and Copy Invitation Link**. The account remains in `INVITED` status until its intended administrator uses the single-use link to create a password. Share the link securely and only with that recipient.
