# Hope Haven Library role permissions

The backend database role is authoritative. A request's JWT role claim, browser storage, URL, and request body cannot grant a role. Protected requests reload the account from `users`, verify its `roles` relationship, and then apply route-level authorization. The built-in roles are:

| Role | Dashboard | Permissions |
|---|---|---|
| `SUPER_ADMIN` | `/admin` | All existing `LIBRARIAN` library-management operations, plus exclusive administrator-management APIs and UI. |
| `SECONDARY_ADMIN` | `/admin` | Recognized as an administrator role with `SECONDARY` responsibility. Responsibility-scoped library-management APIs are not enabled yet; access to `Admin Management` is denied. |
| `TVET_ADMIN` | `/admin` | Recognized as an administrator role with `TVET` responsibility. Responsibility-scoped library-management APIs are not enabled yet; access to `Admin Management` is denied. |
| `LIBRARIAN` | `/admin` | Existing administrative books/copies, categories and subjects, languages, shelf locations, member accounts and cards, educational structure, borrowing/returns, fines/payments, e-books, reports, audit logs, notifications, and system settings. Cannot use `Admin Management`. |
| `STUDENT` | `/student` | Browse the catalog; use allowed e-books and library services; access their own borrowings, fines, messages, notifications, profile, and QR card. Student-only recent activity remains limited to this role. |
| `TEACHER` | `/teacher` | Browse the catalog; use allowed e-books and library services; access their own borrowings, fines, messages, notifications, profile, and QR card. Cannot access student management or librarian tools. |
| `GUEST` | `/guest` | Browse the catalog and use services explicitly available to guests; access only their own profile, borrowings, fines, messages, notifications, and QR card. Cannot access student-only activity or another user's private records. |

## Enforcement details

- Existing library-management mutations and private management lists are guarded by backend `requireRole('LIBRARIAN')`; this includes `SUPER_ADMIN` through explicit compatibility handling, but not `SECONDARY_ADMIN` or `TVET_ADMIN`.
- Every administrator-management endpoint uses backend `requireRole('SUPER_ADMIN')`. Role changes and account status are re-read from the database, and administrator accounts are excluded from ordinary user-management mutations.
- Permissions are inherited from the configured role; the administrator-management API rejects individual permission overrides rather than persisting unenforced grants.
- Member-facing borrowing, fines, notifications, messages, QR-card downloads, and e-book bookmarks are scoped to the authenticated user. Members cannot choose another user ID for self-service requests.
- Members cannot create `LIBRARIAN` accounts. The user-management API permits only a librarian to create ordinary accounts; promotion or role changes also require librarian authorization and are audited.
- Login, QR login, `/api/auth/me`, and every protected API request validate the stored role and role relationship. Missing legacy role IDs are backfilled only from a matching valid role; unknown or conflicting assignments fail closed.
- The frontend provides distinct role-guarded dashboard paths. The old `/dashboard` URL redirects to the matching role dashboard for compatibility. `/admin` admits configured admin dashboards, while backend access to library operations remains restricted as described above.
- Public account-request creation, public catalog browsing, health checks, and aggregate report summaries do not expose private account records or administrative operations.
