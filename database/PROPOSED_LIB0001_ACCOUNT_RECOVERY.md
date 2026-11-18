# Proposed LIB0001 Account Recovery Procedure

> **Status: PROPOSED — pending formal institutional approval.**
> This is not an approved Hope Haven School policy. Do not issue or activate a
> recovery credential until the required institutional verification and
> two-person approval have been completed and formally recorded.

## Scope and account protection

This procedure applies only to the existing Hope Haven Library account with
database user ID `1` and customer ID `LIB0001`. It must preserve that account's
identity, email address, active status, and `SUPER_ADMIN` role. It must not
create another administrator, issue a reusable emergency password, or grant a
login session or general account access.

The database was verified on 2026-11-17. The existing account matched the
expected identity and role. A logical backup of `hope_haven_library` was
restored into a separate MariaDB 10.4.32 test instance: all 33 tables and
1,598 rows matched, as did both triggers and the LIB0001 identity/role check.
No account or password was changed during these checks.

## Proposed authorization and verification

1. The requester appears in person before the Head of School or an officially
   designated school representative, who verifies the requester's identity
   in person.
2. The Head of School authorizes the recovery. A second approver—an authorized
   IT Administrator or another independently designated senior school
   official—reviews and independently approves it.
3. Neither approver may issue the credential alone. An authorized IT
   Administrator may operate the recovery only after both approvals have been
   independently recorded.
4. Before issuance, the operator confirms that the database still contains
   exactly one matching LIB0001 record with ID `1`, the expected identity and
   email, `SUPER_ADMIN` role, and active status. A mismatch or duplicate stops
   the process for investigation; the record must not be recreated or altered
   to make the check pass.

Record the verification date and method, both approvers' names and roles,
approval dates, and the responsible operator. Do not retain identity document
images or details.

## Proposed one-time recovery credential

These are proposed technical defaults and require institutional approval
before implementation or use:

- Generate a cryptographically secure random 256-bit token.
- Store only its cryptographic hash; never store or log the plaintext token.
- Expire the token 15 minutes after issuance and bind it to user ID `1` and the
  sole purpose of setting a new normal password.
- Consume it atomically so concurrent or later submissions cannot reuse it.
  Reject invalid, expired, and already-used tokens; rate-limit and audit
  failures without recording the token.
- The token must not create an authenticated session or authorize any other
  endpoint. Successful use permits only setting a new normal password for the
  existing account; subsequent access uses ordinary password login.
- The institutional credential-delivery method must be approved before
  deployment. Do not put the token in email, logs, audit records, URLs, or
  notifications. Notifications to the verified institutional email may report
  that recovery was initiated or completed, but must contain no token or
  password.
- On successful password change, revoke the token and related outstanding
  recovery attempts, update the existing account only, and invalidate prior
  sessions. Preserve the account ID, identity, email, and role.

## Audit and failure handling

Record issuance time and expiry, verification method, both approvers and their
roles, operator, failed or successful consumption, and completion status.
Never record passwords, tokens, or identity document images. If verification,
approval, account matching, notification, or token consumption fails, do not
issue a substitute credential automatically; stop, record the failure
metadata, and require the authorized parties to review and reauthorize.

## Required approvals and evidence

The following items are still required; none is established by this proposal:

- Formal institutional approval of this procedure by the Head of School or
  officially designated representative.
- A second, independent approval by an authorized IT Administrator or another
  officially designated senior school official. The approvers' roles and
  authority must be confirmed by the institution.
- A recorded in-person identity check by the Head of School or designated
  representative, plus the institutional representative's confirmation that
  the requester is authorized to control LIB0001.
- The name and role of the authorized recovery operator, and confirmation of
  whether the operator may also be the second approver or must be a separate
  person.
- Formal approval of the credential delivery method, verified notification
  destination, 256-bit token, 15-minute expiry, audit retention/access rules,
  rate limits, and password-change-only scope.
- Reconfirmation immediately before issuance that the existing LIB0001 record
  is still the unique matching active `SUPER_ADMIN` account with ID `1`.
- The requester's separate, explicit authorization to issue the token after
  the approvals and ownership verification have been reviewed.

Retain an approval record or reference number and the fields below in an
access-controlled audit location. Do not attach identity documents or record
passwords, tokens, or other authentication secrets.

## Approval record template

**Status:** PENDING — proposed procedure; not approved for activation  
**Request reference:** ______________________________  
**Account:** Existing LIB0001 / database user ID 1  
**Requested recovery date/time and time zone:** ______________________________

### Ownership verification

- Requester identity verified in person by: ______________________________
- Verifier's official role and authority basis: ______________________________
- Verification date/time and method: ______________________________
- Evidence/reference number (no identity-document details): ______________________________
- Institutional confirmation that requester is authorized to control LIB0001:
  `YES / NO`
- Existing account check completed immediately before issuance
  (unique ID 1, LIB0001, expected identity/email, active, SUPER_ADMIN):
  `YES / NO`
- Operator's check reference and timestamp: ______________________________

### Independent approvals

**Approver 1 — Head of School or designated representative**

- Name and official role: ______________________________
- Authority/designation reference: ______________________________
- Decision: `APPROVE / REJECT`
- Date/time and signature or controlled approval reference: ______________________________

**Approver 2 — authorized IT Administrator or designated senior official**

- Name and official role: ______________________________
- Authority/designation reference: ______________________________
- Independent review completed: `YES / NO`
- Decision: `APPROVE / REJECT`
- Date/time and signature or controlled approval reference: ______________________________

**Recovery operator**

- Name and official role: ______________________________
- Separate from approvers, or approved overlap basis: ______________________________
- Date/time recovery was authorized for execution: ______________________________

### Approved technical controls and final authorization

- Credential delivery method and approval reference: ______________________________
- Verified notification destination reference (do not include the full address
  unless required by the controlled audit system): ______________________________
- Token policy approved (256-bit random, 15-minute expiry, atomic single use,
  password-change-only, no session): `YES / NO`
- Audit and rate-limit requirements approved: `YES / NO`
- Requester's explicit authorization to issue after reviewing both approvals:
  `PENDING / GRANTED / DENIED`
- Authorization date/time and reference: ______________________________
- Recovery completion status/reference, if later completed: ______________________________

## Activation gate

Before any implementation is activated or any credential is issued, Hope Haven
School must formally approve this proposal, designate the named institutional
roles and the delivery method, and record the required two-person approval.
After those prerequisites are provided and checked, obtain the requester's
separate explicit authorization before issuing any token. Until then, this
document describes a proposal only. No recovery token or emergency password
has been issued or activated.
