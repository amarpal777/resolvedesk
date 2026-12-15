# ResolveDesk

ResolveDesk is an IT service desk for handling employee requests, support queues, and incident follow-up. It combines a Next.js workspace with an Express REST API, PostgreSQL, and scheduled SLA escalation.

**[Open the live ResolveDesk demo](https://resolvedesk-amarpal777.vercel.app/)** and select **Explore read-only demo** to browse fictional tickets and knowledge articles. If the backend is asleep, the first visit may take about a minute.

## What you can do

| Role | Workspace permissions |
| --- | --- |
| Employee | Create and track your requests, post public replies, exchange attachments, receive updates, and read published knowledge articles. |
| Support Engineer | Triage and assign the shared queue, add internal notes, resolve and reopen tickets, track SLA performance, and maintain knowledge articles. |
| Administrator | Use the support workspace and manage accounts, roles, SLA targets, workspace settings, and audit history. |

## Screenshots

![Service desk overview and ticket queue](docs/screenshots/service-desk.png)

| Ticket detail | Dark mode |
| --- | --- |
| ![Ticket conversation, assignment, and SLA](docs/screenshots/ticket-detail.png) | ![Service desk overview in dark mode](docs/screenshots/dark-mode.png) |

## Technology stack

| Layer | Tools |
| --- | --- |
| Web | Next.js App Router, React, TypeScript, Tailwind CSS, shadcn/ui-style Radix primitives, Recharts |
| API and identity | Express, Zod, JWT sessions in HTTP-only cookies, server-side role checks, OpenAPI and Swagger UI |
| Storage and jobs | PostgreSQL, Drizzle ORM and migrations, Redis, BullMQ, Socket.IO |
| Verification and deployment | ESLint, Vitest, Supertest, Playwright, Docker Compose, GitHub Actions |

## Run with Docker Compose

From the repository root, copy `.env.example` to `.env` (`cp .env.example .env` on Bash or `Copy-Item .env.example .env` in PowerShell). Use Docker with the Compose plugin and confirm that `docker compose run --help` lists `--env-from-file`. Set `POSTGRES_PASSWORD` and `JWT_SECRET` to separate random values in `.env`. Use URL-safe characters for the database password because Compose uses it in a connection URL. Generate each value with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

You can also generate them with `openssl rand -hex 32` if Node.js is unavailable on the Docker host. The Compose services set their database and Redis URLs for the private container network.

```bash
docker compose config --quiet
docker compose build api
docker compose up -d --wait db redis
docker compose run --rm --no-deps api npm run db:migrate
```

For a demo, create a local `.env.demo` file with one entry, `DEMO_PASSWORD`, and give it an independently generated password of at least 12 characters. Pass that file only to the seed container.

```bash
docker compose run --rm --no-deps --env-from-file .env.demo api npm run db:seed
docker compose up -d --wait
```

Open [ResolveDesk](http://localhost:3000) and [Swagger UI](http://localhost:3000/api/docs/). To stop the stack while keeping its data, run `docker compose down`. For a deployment with your own users, replace demo seeding with the administrator bootstrap described below.

## Run with Node.js

Use Node.js 22.12 or newer, PostgreSQL 17 and Redis 7 or newer. Start PostgreSQL and Redis locally. Create a database named `resolvedesk` and give your application database role access to it, including permission to apply migrations. From the repository root, copy `.env.example` to `.env` and set:

- `DATABASE_URL` to the PostgreSQL connection URL for your application role and database. Percent-encode special characters in URL credentials.
- `JWT_SECRET` to an independently generated random value of at least 32 characters.
- `DEMO_PASSWORD` to a separate password of at least 12 characters. Use this for the demo only.
- `REDIS_URL` if your Redis instance uses a different address or requires authentication. Keep the example origins and cookie setting for the default local HTTP setup.

```bash
npm ci
npm run db:migrate
npm run db:seed
npm run dev
```

Open [ResolveDesk](http://localhost:3000). Next.js listens on loopback and proxies `/api` and `/socket.io` to Express on port 4000. The lockfile and repository npm configuration are used by both the local and container installations.

## Demo accounts

Seeding creates fictional service requests, knowledge articles and users. All demo accounts use the password you supplied to the seed process.

| Role | Demo email |
| --- | --- |
| Administrator | `admin@resolvedesk.test` |
| Support Engineer | `engineer@resolvedesk.test` |
| Employee | `employee@resolvedesk.test` |

To see the roles work together, create a request as the employee. Open a separate browser session as the engineer, assign and resolve the ticket, and watch the employee session receive the update.

## Architecture

```mermaid
flowchart LR
    Browser["Browser · React, Tailwind, shadcn/ui"] -->|Same-origin HTTPS| Next["Next.js workspace and proxy"]
    Next -->|REST and WebSocket| API["Express API and Socket.IO"]
    API -->|Drizzle transactions| PG[("PostgreSQL")]
    API -->|Enqueue and run schedules| Queue[("Redis · BullMQ")]
    Queue --> Worker["SLA worker"]
    Worker -->|Escalations, audit, notifications| PG
    Worker -->|After commit| API
```

| Path | Responsibility |
| --- | --- |
| `app/` | Next.js entry point, theme, and application styles |
| `components/` | Workspace shell, role-specific screens, shadcn/ui primitives |
| `api/` | Auth, ticket workflows, administration, analytics, and SLA processing |
| `api/db/`, `drizzle/` | Schema, connection, bootstrap, seed, and versioned migrations |
| `shared/` | Roles, states, transitions, priorities, and service targets |
| `tests/`, `e2e/` | Vitest, Supertest, and Playwright suites |

## Database design

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : signs_in
    USERS ||--o{ TICKETS : requests
    USERS o|--o{ TICKETS : handles
    USERS o|--o{ TICKETS : resolves
    USERS ||--o{ COMMENTS : writes
    USERS ||--o{ ATTACHMENTS : uploads
    USERS ||--o{ ARTICLES : authors
    USERS o|--o{ AUDIT_EVENTS : acts
    USERS ||--o{ NOTIFICATIONS : receives
    TICKETS ||--o{ COMMENTS : contains
    TICKETS ||--o{ ATTACHMENTS : includes
    TICKETS o|--o{ AUDIT_EVENTS : records
    TICKETS ||--o{ NOTIFICATIONS : generates
    NOTIFICATIONS {
        uuid id PK
        uuid user_id FK
        integer ticket_id FK
        boolean internal
        timestamptz read_at
    }
    SETTINGS {
        integer id PK
        text workspace
        jsonb sla_minutes
    }
    TICKETS {
        integer id PK
        uuid requester_id FK
        uuid assignee_id FK
        uuid resolved_by_id FK
        enum status
        enum priority
        timestamptz due_at
        timestamptz resolved_at
        timestamptz escalated_at
    }
```

## API

Interactive documentation lives at `/api/docs/`. The schema is available at `/api/openapi.json`. Send a JSON email and password to `POST /api/auth/login` on the same origin. The API sets the `rd_session` cookie. Swagger UI and the browser reuse it for protected requests.

| Resource | Operations |
| --- | --- |
| `/api/auth` | Login, session identity, logout |
| `/api/tickets` | Search and paginate, create, edit, assign, resolve, reply, exchange attachments |
| `/api/analytics` | Queue totals, UTC daily ticket volume, SLA compliance, engineer results |
| `/api/articles` | Search, read, create, publish, edit and delete |
| `/api/notifications` | Read your inbox and mark notices read |
| `/api/users`, `/api/settings`, `/api/audit` | Roles and accounts, SLA policy, audit history |

Ticket lists accept `q`, `status`, `priority`, `category`, `assignment`, `overdue`, `sort`, `page`, and `limit`. API errors have an `error` field and an HTTP status that callers can use for handling.

## Engineering decisions

- The API verifies the JWT signature, expiry, issuer and audience, then loads a live session and account from PostgreSQL. Logout, password changes, deactivation, and role changes revoke sessions. Passwords are salted and hashed with scrypt.
- Employee ticket access is enforced by requester ownership in the API. Socket.IO authenticates the same cookie and broadcasts invalidation events to authorised rooms. The UI refreshes persisted data on receipt and periodically reconciles missed events.
- Ticket updates, resolution history, and notifications commit together. Row locks serialize competing writes. The SLA worker queues deadline checks and reconciles outstanding tickets every minute by default. Each escalation is recorded once in a transaction. BullMQ retries jobs with exponential backoff and retains recent failures. Escalations notify the assignee and active administrators.
- SLA deadlines use elapsed time from ticket creation. Reprioritising an active ticket or reopening a resolution applies the current target from the original creation time. Queue metrics use current status. Resolution analytics use timestamped resolutions in the chosen period, with engineer results credited to the staff member who recorded the resolution. Imported rows without a resolver fall back to their assignee.
- Attachments use bounded multipart uploads, format checks, ticket-scoped access, and forced downloads. File bytes stay in PostgreSQL so metadata and ticket history commit with the upload. Workspace deployments can add malware scanning and object storage when volume or policy requires them.
- Ticket and article search uses escaped PostgreSQL substring matching. Structured filters, time ranges, foreign keys, and stable pagination use indexed columns where applicable.

## Testing

Create a **disposable** PostgreSQL database with a different name, such as `resolvedesk_test`, and set `TEST_DATABASE_URL` in `.env`. The integration suite migrates it and clears its application tables. With no test URL, Vitest skips the database-backed cases. Playwright uses the separate application database from `DATABASE_URL`, which must already be migrated and seeded with the `DEMO_PASSWORD` in `.env`. Keep PostgreSQL and Redis running and stop the development server before starting Playwright.

```bash
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The API integration suite exercises role boundaries, ticket transitions, private notes, attachment access, SLA idempotence, knowledge publication, and session revocation. Playwright uses independent sessions to exercise employee and engineer collaboration, live updates, and administration navigation. GitHub Actions defines two jobs. One runs static checks, PostgreSQL-backed tests, the production build and Playwright. The other builds the Compose image and checks a seeded login and ticket query through the web proxy.

## Deployment

The [Render Free portfolio setup](docs/portfolio-deployment.md#render-free-portfolio-demo) uses Vercel Hobby, Neon Free and Upstash Redis Free. Render sleeps after 15 minutes without inbound traffic. A cold start can take about a minute, and the SLA worker reconciles overdue tickets on startup. Upstash stops accepting commands after the monthly Free allowance is used. The public demo permits read-only access to fictional employee data and limits HTTP and realtime traffic. Use the Docker deployment for continuous background processing.

For the low-cost split setup, see the [Vercel, Railway and Neon portfolio deployment guide](docs/portfolio-deployment.md).

1. Run PostgreSQL and Redis on private networks. Persist Redis queue data and schedule PostgreSQL backups. Run migrations as a release step before starting the API.
2. Use a TLS reverse proxy with WebSocket upgrade support. Set `WEB_ORIGIN` to the exact public HTTPS origin, `COOKIE_SECURE=true`, and supply a fresh `JWT_SECRET` through your secret manager. Set the internal `API_ORIGIN` when building Next.js. Leave `TRUST_PROXY_HOPS=0` unless the API is reachable only through trusted proxies that overwrite incoming forwarding headers and the configured hop count matches the deployed path.
3. To create a first administrator, set `ADMIN_EMAIL`, `ADMIN_NAME` and `ADMIN_PASSWORD` only for the bootstrap command. With Node.js, run `npm run db:bootstrap`. With Compose, supply the three variables in a private one-off file and run `docker compose run --rm --no-deps --env-from-file .env.bootstrap api npm run db:bootstrap`. Remove the one-off file when finished.
4. Start one API replica. Use `/api/health` for liveness and monitor PostgreSQL, Redis, application errors and BullMQ failures separately.

## Known limitations

- ResolveDesk serves one workspace. Scaling to multiple API replicas requires shared rate limiting and Socket.IO routing.
- SLA targets track elapsed resolution time. Business calendars, first-response targets and email or SMS alerts are outside the current scope.
- Attachments are limited to 5 MiB each and 20 per ticket. They are stored in PostgreSQL and checked by file signature or text decoding. The application has no malware scanning pipeline.
- Authentication uses app-managed passwords. SSO, MFA and self-service password recovery are unavailable. Administrators can reset passwords.
- Audit events are stored in PostgreSQL as part of application operations. They are editable by database operators and are not tamper-evident.
- Analytics reflect the current ticket records. Reopening a ticket removes its previous resolution from the current resolution metrics.

The screenshots in this repository show the running app with fictional seed records. Keep local environment files, database exports and browser traces out of the public repository.
