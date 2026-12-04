# Threat model (STRIDE-lite)

Scope: the `RequisitionService` API, the approuter and the container as shipped in this repository. This is a starting point, not a complete assessment. Trust boundaries: internet -> approuter -> service -> database; identity provider (XSUAA) is trusted.

| STRIDE | Threat | Mitigation in this repo | Residual risk / not covered |
|--------|--------|-------------------------|------------------------------|
| Spoofing | Calling the API without or with a forged identity | `@requires: authenticated-user`; production auth via XSUAA JWT validation (`@sap/xssec`); mocked users only in `[development]` | The service is reachable directly if it is exposed without the approuter; direct access still needs a valid JWT. XSUAA path not tested against real tokens. |
| Spoofing | Dev credentials in production | Mock users are only defined in the `development` profile; image runs with `NODE_ENV=production` | Someone running the image with `NODE_ENV=development` would get mocked auth. |
| Tampering | Client sets `status`, `requester`, `department`, `decidedBy` | `@readonly` + server-side assignment from the authenticated user | `department` comes from the identity attribute; if the IdP/role assignment is wrong, authorization is wrong. |
| Tampering | Invalid state transitions, self-approval, races | State machine, four-eyes check, conditional `UPDATE ... WHERE status = old` | Admin may do everything by design. |
| Tampering | Invalid or oversized input | `@mandatory`, `@assert.range`, length limits, enums, 50 max page size | No limit on request body size beyond the framework default; add at the gateway. |
| Repudiation | Who did what? | `managed` aspect (`createdBy/At`, `modifiedBy/At`), `decidedBy` | No immutable audit log, no change history of field values. Use SAP Audit Log Service if required. |
| Information disclosure | Reading other users' data (IDOR) | Instance-based `@restrict` on `Requisitions` and `Items`; 404 for invisible rows | `$expand`/`$filter` side channels were not exhaustively analyzed. |
| Information disclosure | Stack traces, internals in errors | Generic 5xx in production, JSON 404, central handler, tests check for stack/path leaks | CAP logs full errors (incl. stack) server-side; protect log access. |
| Information disclosure | Secrets/PII in logs | Own log record has no headers/query/body/user ids; header allow-list masking; OData request logging off in production | Free-text fields (`title`) can still appear in error details logged by CAP. |
| Information disclosure | Cross-origin reads | CORS allow-list, default empty; CSP/CORP headers | Misconfigured `CORS_ORIGINS` (e.g. wildcard-like lists) re-opens this. |
| Denial of service | Request floods, huge result sets | In-memory per-IP limiter, `@cds.query.limit` | Limiter is per process, trivially bypassed by distributed clients or when `TRUST_PROXY` is wrong (everyone shares the proxy IP). Use platform rate limiting. Expensive OData queries are not otherwise bounded. |
| Elevation of privilege | Using a role for broader access than intended | Roles map to scopes; per-instance rules; no `Privileged` users in handlers; approuter scope checks per method | `Requester`+`Approver` combination handled by the four-eyes check only. Role collection assignment is an organizational control. |
| Elevation of privilege | Vulnerable dependencies | `npm ci`, lock file, Dependabot, `npm audit --omit=dev` in CI (non-blocking) | Audit is informational; nobody is forced to react. Dev dependency `@sap/cds-dk` has an open advisory (`ws`). |
| Supply chain | Image/build tampering | Pinned lock file, multi-stage, non-root | Base image `node:20-slim` is tag-pinned, not digest-pinned; no image signing or SBOM. |

Not modeled: tenant isolation (the template is `dedicated` single-tenant), data protection law requirements (retention, deletion, data subject rights), HANA-specific hardening, network policies, secrets management beyond service bindings.
