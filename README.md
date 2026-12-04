# cap-secure-starter

A hardened starter template for the [SAP Cloud Application Programming Model](https://cap.cloud.sap) (CAP, Node.js): a small but real **purchase requisition** app with a role model, instance-based authorization, input validation, security middleware, a production profile for SAP BTP (XSUAA / HANA) and a container image.

> Unofficial community template, not affiliated with or endorsed by SAP SE. SAP, SAP BTP, CAP etc. are trademarks of SAP SE.
> This is **not** a certified reference architecture. Review everything against your own threat model before using it for real data. The HANA and XSUAA production path has **not** been tested against a real BTP account (see [Limitations](#limitations)).

Deutsche Kurzfassung: [README.de.md](README.de.md) - Bedrohungsmodell: [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md)

## What you get

- Domain: `Requisitions` (+ `Items`) and `RequisitionService` at `/requisitions` (OData V4)
- Roles: `Requester` (create / read and edit own drafts, submit), `Approver` (read own department, approve / reject), `Admin` (everything incl. delete)
- State machine `DRAFT -> SUBMITTED -> APPROVED | REJECTED`, four-eyes rule (nobody decides on their own request)
- Local dev: SQLite + mocked users (with a `department` attribute); production: `xsuaa` + `hana` profile
- Security middleware: helmet headers, CORS allow-list, small in-memory rate limiter, structured logging without secrets, central error handler
- `xs-security.json`, `mta.yaml`, approuter `xs-app.json`, hardened multi-stage Dockerfile, GitHub workflows (tests on Node 20 + 22, image publishing, Dependabot)
- 31 tests that run against the real server with real HTTP requests (`node:test`)

## Quickstart

Requires Node.js 20 or newer.

```bash
npm install
npm test          # 31 tests, in-process server, in-memory SQLite
npm start         # http://localhost:4004  (in-memory SQLite, mocked auth)
```

Mocked dev users (defined in `.cdsrc.json`, **only** in the `development` profile; password = user name):

| user  | roles               | department |
|-------|---------------------|-----------|
| alice | Requester           | SALES |
| bob   | Requester           | SALES |
| carol | Approver            | SALES |
| dave  | Approver            | IT |
| frank | Requester, Approver | SALES |
| erin  | Admin               | SALES |

```bash
# unauthenticated -> 401
curl -i localhost:4004/requisitions/Requisitions

# alice creates a requisition (status/requester/department are set by the server)
curl -s -u alice:alice -H 'Content-Type: application/json' \
  -d '{"title":"Laptops","amount":1500.5,"currency":"EUR"}' \
  localhost:4004/requisitions/Requisitions
# -> note the "ID" in the response

ID=<paste the ID>
# alice submits it
curl -s -u alice:alice -X POST -H 'Content-Type: application/json' -d '{}' \
  "localhost:4004/requisitions/Requisitions($ID)/RequisitionService.submit"

# bob cannot see it (404), dave (other department) cannot see it either
curl -s -u bob:bob  "localhost:4004/requisitions/Requisitions($ID)"
curl -s -u dave:dave "localhost:4004/requisitions/Requisitions($ID)"

# carol (Approver, same department) approves
curl -s -u carol:carol -X POST -H 'Content-Type: application/json' -d '{"reason":"ok"}' \
  "localhost:4004/requisitions/Requisitions($ID)/RequisitionService.approve"

# invalid input -> 400
curl -s -u alice:alice -H 'Content-Type: application/json' \
  -d '{"title":"x","amount":-1,"currency":"XXX"}' localhost:4004/requisitions/Requisitions

# admin deletes
curl -s -u erin:erin -X DELETE "localhost:4004/requisitions/Requisitions($ID)"
```

Note: `npm start` uses an in-memory database, so data is gone after a restart. For a file database use `npm run deploy:sqlite` (creates `db.sqlite`, git-ignored).
CAP prints a warning that the custom action `reject` shadows a method of the base service class. It is harmless here (the typed method is not used); rename the action if you want a silent start.

## Security decisions

| What | Why | Where in the code |
|------|-----|-------------------|
| All endpoints require a login (`authenticated-user`) | No anonymous access by accident | `srv/requisition-service.cds` (`@requires`) |
| Role + instance-based `@restrict` (`createdBy = $user`, `department = $user.department`) | A role alone must not expose other users' data (IDOR/BOLA) | `srv/requisition-service.cds` |
| `Items` restricted via the parent (`requisition.createdBy = $user`) | Child entities are separate endpoints and must not bypass parent rules | `srv/requisition-service.cds` |
| Server-controlled fields are `@readonly` and set in a handler from the authenticated user | Mass assignment: clients cannot set `status`, `requester`, `department`, `decidedBy` | `srv/requisition-service.cds`, `srv/requisition-service.js` (`before CREATE`) |
| State machine + four-eyes check, conditional UPDATE on old status | Prevent invalid transitions, self-approval and races | `srv/requisition-service.js` (`#transition`) |
| Only DRAFT is editable/deletable by the owner | Approved data must not change under the approver | `srv/requisition-service.js` (`before UPDATE/DELETE`) |
| `@mandatory`, `@assert.range`, length limits, enum currency/status | Reject bad input at the framework level | `db/schema.cds` |
| `@cds.query.limit` default 20 / max 50 | No unbounded result sets | `srv/requisition-service.cds` |
| `cuid` + `managed` aspects | Non-guessable keys, audit fields (`createdBy/At`, `modifiedBy/At`) are read-only | `db/schema.cds` |
| No `cds.User.Privileged`, no foreign `cds.tx` in handlers | Handlers run with the caller's rights, so `@restrict` also applies to internal lookups | `srv/requisition-service.js` |
| helmet headers incl. strict CSP (`default-src 'none'`) | Defense in depth for browsers (API only, no HTML) | `srv/lib/security-middleware.js` (`securityHeaders`) |
| CORS allow-list from `CORS_ORIGINS`, CAP's permissive dev CORS disabled | Default: no cross-origin access | `srv/lib/security-middleware.js`, `package.json` (`cds.server.cors=false`) |
| In-memory rate limiter (100 req/min/IP, env `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`) | Takes the edge off trivial abuse. Per process only - **use the platform in production** (approuter, API Management, WAF/ingress) | `srv/lib/security-middleware.js` (`rateLimit`) |
| Request log: method, path without query, status, duration, request id only; header masking is an allow-list; OData query logging off in production | No Authorization/cookies/personal data in logs | `srv/lib/security-middleware.js`, `package.json` (`cds.log`) |
| Central error handler, generic 5xx messages in production, JSON 404 | No stack traces or internals to clients | `srv/lib/security-middleware.js`, `srv/server.js`, CAP's own production sanitizing |
| Mock users only in `[development]` profile | They cannot be loaded in production | `.cdsrc.json` |
| XSUAA scopes/role templates/role collections, token validity 15 min / refresh 1 h, `tenant-mode: dedicated` | Least privilege, short-lived tokens | `xs-security.json` |
| Approuter: `authenticationType: xsuaa`, CSRF protection, per-method scopes | Browser entry point with login, CSRF protection and coarse scope checks | `app/router/xs-app.json` |
| Container: multi-stage, `npm ci --omit=dev`, non-root `node` user, healthcheck, `NODE_ENV=production` | Small attack surface, no dev tooling in the image | `Dockerfile`, `.dockerignore` |
| `npm audit` + Dependabot (npm, actions, docker) | Dependency hygiene | `.github/` |

## Configuration (environment)

| variable | default | meaning |
|----------|---------|---------|
| `PORT` | 4004 | listen port |
| `CORS_ORIGINS` | (empty) | comma separated allowed origins |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | 100 / 60000 | per-IP limit per window |
| `TRUST_PROXY` | (unset) | set e.g. `1` behind a reverse proxy/approuter so the client IP is used |

## Docker

```bash
docker build -t cap-secure-starter .
```

The image uses the **production profile** (XSUAA + HANA) and therefore fails closed at start if no service bindings are present. Run it on a platform that provides bindings (e.g. Cloud Foundry or Kubernetes with service bindings). Health endpoint: `GET /health` (unauthenticated, returns `{"status":"UP"}`).
Tagged releases (`v*`) are published to `ghcr.io/algebrainx/cap-secure-starter` by `.github/workflows/publish-image.yml`.

## Deployment to SAP BTP (Cloud Foundry)

`mta.yaml` describes the service module, the HDI deployer, the approuter and the XSUAA/HANA resources; `xs-security.json` defines scopes and role collections. For building and deploying (`mbt`, `cf deploy`, assigning role collections and the `department` attribute to users in the BTP cockpit) follow the SAP documentation for CAP deployment to Cloud Foundry. Verify `mta.yaml` against the current SAP guidance - it was not deployed in this repository's tests.

## Limitations

- Not a certified or official reference; review it against your threat model. See [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).
- Tested: install, `cds build --production`, SQLite deploy, in-process server with mocked users (31 tests), Docker image build and container start with fake service bindings (health check OK, unauthenticated requests get 401).
- **Not tested:** real HANA, real XSUAA tokens/role collections, approuter, `mbt` build, a BTP deployment.
- Uses `@sap/cds` 9 (Node 20+). CAP 10 requires Node 22.12+; upgrade deliberately.
- `@sap/cds-dk` (dev only) currently pulls a `ws` version with a known advisory; it is not part of the production image or `npm audit --omit=dev`.
- The rate limiter and the department attribute handling are simple by design (see threat model).

## License

MIT, see [LICENSE](LICENSE).
