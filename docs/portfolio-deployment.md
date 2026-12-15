# Portfolio deployment

## Render Free portfolio demo

Use one Render Free Docker web service for Express, Socket.IO and the BullMQ worker. Reuse the dedicated Neon Free database for tickets, sessions and attachments, and the existing Vercel Hobby project for the frontend. Use a dedicated Upstash Redis Free database in a single region close to Render. Keep eviction disabled and use the native `rediss://` TLS URL.

1. In Render, create a **Web Service** from the repository root. Select **Docker**, `./Dockerfile.api`, the **Free** instance type, one replica and `/api/health` as the health check path. Leave `API_PORT` unset and use Render's injected `PORT`. Use a workspace without a payment method so excess bandwidth suspends the service and excess build minutes block builds. [Render Free](https://render.com/docs/free) · [Render Docker](https://render.com/docs/docker)
2. Confirm the existing Neon database is dedicated to fictional data. Use its pooled TLS URL as `DATABASE_URL`. Run `node --env-file=.env.portfolio --import tsx api/db/migrate.ts` from a trusted workstation with the direct TLS URL in the ignored environment file. Seed only an empty database using `node --env-file=.env.portfolio --import tsx api/db/seed.ts` with an independent private `DEMO_PASSWORD` in that file. Keep the migration credentials off Render.
3. Set the Render variables below in the service's environment settings. Keep the Upstash account without a payment method. Adding one converts its free resources to usage-based billing. [Upstash Redis integration](https://upstash.com/docs/redis/integrations/bullmq) · [Upstash billing](https://upstash.com/docs/redis/howto/upgrade-database)

   | Render variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Existing Neon pooled TLS URL |
   | `REDIS_URL` | Dedicated Upstash native TLS URL |
   | `JWT_SECRET` | Independent random secret of at least 32 characters |
   | `WEB_ORIGIN` | Exact existing Vercel production origin without a trailing slash |
   | `COOKIE_SECURE` | `true` |
   | `TRUST_PROXY_HOPS` | `0` for coarse API rate limits behind the proxy |
   | `SLA_RECONCILE_MINUTES` | `30` |
   | `SLA_REDIS_LOW_POLLING` | `true` |
   | `PUBLIC_DEMO_MODE` | `true` for the public demo |

4. In the existing Vercel Hobby project, set `API_ORIGIN` and `NEXT_PUBLIC_REALTIME_ORIGIN` to the Render HTTPS origin in the Production environment, then deploy. The checked-in Vercel config selects Next.js and excludes the Render backend sources from the Vercel upload. The frontend-origin cookie and same-origin REST rewrite bind sessions to the Vercel host. Socket.IO connects directly to Render with a short-lived session token. Follow the workflow checks in step 4 of the Vercel section below using the Render origin.

Render sleeps after 15 minutes without inbound traffic and takes about a minute to wake. The worker pauses with the API, so overdue alerts can be delayed until startup reconciliation. Visitors cannot schedule work in Redis. A shared HTTP request limit and limits on realtime handshakes and concurrent sockets protect the single demo instance. Anonymous visitors can still consume hosting bandwidth or keep the database active through genuine use. Monitor provider quotas and turn off `PUBLIC_DEMO_MODE` to revoke anonymous sessions if needed. External keep-alive requests are unnecessary.

Low polling retains BullMQ's queue markers, watchdog, retries and startup reconciliation. Idle Redis waits can last up to 150 seconds and the worker checks for stalled jobs every two minutes. Recovery of a job interrupted during execution can take longer in this profile. Upstash's usage metrics include commands executed inside Lua scripts, so client-side request totals undercount queue usage. On Free, Redis returns errors after the 500,000-command monthly quota is used. Review Upstash's usage metrics before opening the demo and periodically after deployment. Upstash can remove an unused Free database after roughly 30 days. [Upstash Redis pricing](https://upstash.com/pricing/redis) · [Usage metrics](https://upstash.com/docs/redis/howto/insights) · [Quota and inactivity behaviour](https://upstash.com/docs/redis/help/faq)

## Railway setup

Run the Next.js web app on Vercel Hobby, the Express API and BullMQ worker in **one Railway service**, PostgreSQL on Neon Free, and Redis on a private Railway service. Use the generated domains. Cloud provisioning and billing changes are separate from the repository setup.

## Platform compatibility

| Workload | Placement |
| --- | --- |
| Next.js pages and assets | Vercel. The browser calls `/api` on the frontend origin. Next.js external rewrites forward these calls directly to Railway without a Vercel Function in the API or attachment path. |
| REST, Socket.IO and BullMQ | Railway. REST uses the frontend's host-only session cookie. The browser obtains a 60-second, session-bound handshake token via same-origin REST, then connects directly to Railway over Socket.IO. The persistent worker and realtime event broadcaster share one API replica. |
| Ticket data, sessions and attachments | Neon PostgreSQL. Attachments remain ticket-authorised and transactional in PostgreSQL, with the current 5 MiB per-file and 20-file per-ticket limits. An API redeploy does not remove files. |
| Delayed jobs and recovery schedule | Railway Redis with a persistent volume, password authentication, AOF and `noeviction`. The API reaches Redis over private networking. |

Vercel WebSockets for Functions are generally available. Those connections end at the Function's maximum duration, and that runtime does not provide the persistent Express and BullMQ process this app uses. The split setup preserves the existing worker and socket model. Vercel documents a 120-second timeout for external HTTP rewrites. The 4.5 MB Function payload limit applies to a Function path, which this setup avoids. Verify a near-5 MiB browser upload and download on the deployed domains before announcing the demo. [Vercel WebSockets GA](https://vercel.com/changelog/websocket-support-is-now-generally-available) · [Connection lifecycle](https://vercel.com/docs/functions/websockets) · [External rewrites](https://vercel.com/docs/routing/rewrites) · [Platform limits](https://vercel.com/docs/limits) · [Function limits](https://vercel.com/docs/functions/limitations)

## Cost and operating limits

Provider pricing checked 13 December 2026. Amounts are in USD.

| Service | Starting cost | What can interrupt the demo |
| --- | --- | --- |
| Vercel Hobby | $0/month for eligible personal, non-commercial use | The Hobby usage limits apply to the production site and proxied traffic. [Vercel Hobby](https://vercel.com/docs/plans/hobby) |
| Railway Free, API plus Redis | $0/month while combined usage fits the current $5 monthly credit | Usage includes compute, egress and the Redis volume. BullMQ and WebSockets may keep services awake. Services stop for the billing period if the credit is exhausted. Trial terms and outbound networking eligibility can differ. [Railway Free](https://docs.railway.com/pricing/free-plan) · [Usage rates](https://docs.railway.com/pricing/plans) |
| Neon Free | $0/month within 100 CU-hours and 1 GB PostgreSQL storage per project, subject to the plan's transfer allowance | Idle compute suspends after five minutes. Cold requests can take longer, and the project may be suspended when an allowance is exhausted. Ticket files count toward storage and transfer. [Neon Free allowances](https://neon.com/faqs) · [Storage update](https://neon.com/blog/neon-free-plan-1-gb-per-project) |

The target bill is **$0/month** on the free plans. As an illustration, 0.25 GB combined average Railway RAM, 0.05 average vCPU, 1 GB egress and 0.25 GB volume storage would use about **$3.59** of Railway credit. These inputs are assumptions, so check the dashboard estimate during the first week. If continuous operation needs a paid Railway plan, Hobby is **$5/month minimum**, including the first $5 of resource usage. Usage above that amount costs extra. Plan upgrades and paid spending require approval. [Railway usage dashboard](https://docs.railway.com/projects/project-usage) · [Railway included usage](https://docs.railway.com/pricing/plans#included-usage)

Use `SLA_RECONCILE_MINUTES=30` on Railway. Ticket changes register due work in Redis and escalation runs in the next minute bucket when due. The periodic job recovers missed scheduling and cleans up expired sessions. If Redis scheduling fails or ticket deadlines are changed outside the app, recovery can take up to the configured interval after service is available. With a five-minute Neon idle window, a recovery query every 30 minutes would use roughly 30 CU-hours per 30-day month at 0.25 CU before visitor traffic, startup or other due jobs. The native and Compose defaults keep a one-minute recovery interval. [Neon scale-to-zero](https://neon.com/faqs)

## Deployment steps

### 1. Neon and demo data

1. Create a dedicated **Free** project and database for fictional demo content. Choose PostgreSQL 17 where offered and use the closest available region to Railway. Do not import a work database.
2. Copy the **pooled** connection URL for the Railway API and the **direct** connection URL for migrations and seed. Keep the TLS parameters from Neon. Use an app role with access to the database and a migration role that can create and alter its schema. The roles may be the same for this isolated portfolio project.
3. Railway runs migrations before starting the API. Once the first migration has succeeded, seed the empty database once from the repository root. Install with `npm ci`, then put the direct URL in `DATABASE_URL` and an independently generated private password in `DEMO_PASSWORD` in an ignored local file named `.env.portfolio`.

   ```bash
   node --env-file=.env.portfolio --import tsx api/db/seed.ts
   ```

   If you are preparing data before the first Railway deployment, also run `node --env-file=.env.portfolio --import tsx api/db/migrate.ts` before seeding. With the seed complete, keep the demo data isolated and remove the local secret file when you no longer need it.

### 2. Railway API and Redis

1. Create a single Railway **Free** project. Add the official Redis template, name the service `Redis`, and keep it private. Keep its `/data` volume and password. Confirm AOF is enabled and the Redis eviction policy is `noeviction`. Do not add a public TCP endpoint. [Railway Redis](https://docs.railway.com/databases/redis) · [BullMQ production Redis settings](https://docs.bullmq.io/guide/going-to-production)
2. Add the ResolveDesk GitHub repository as a service using the repository root. Use the checked-in `railway.json` and `Dockerfile.api`. Keep one replica and use the image's start command. The pre-deploy command is `npm run db:migrate` and the health check is `/api/health`. [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles) · [Pre-deploy commands](https://docs.railway.com/deployments/pre-deploy-command)
3. Under the API service's Networking settings, generate its HTTPS Railway domain. Set its target port to **4000** and set `PORT=4000` below so the router, API and health check agree. Keep Redis on private networking.
4. Set these API service variables. Use the final Vercel **production** origin, with no trailing slash. If Vercel has not assigned it yet, create that project first and copy its domain from Settings → Domains.

   | Railway variable | Value |
   | --- | --- |
   | `PORT` | `4000` |
   | `DATABASE_URL` | Neon pooled PostgreSQL URL, with TLS |
   | `DATABASE_MIGRATION_URL` | Neon direct PostgreSQL URL, with TLS |
   | `REDIS_URL` | `${{Redis.REDIS_URL}}`, referencing the private Redis service |
   | `JWT_SECRET` | Independently generated secret of at least 32 characters. Generate with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` |
   | `WEB_ORIGIN` | Exact Vercel production origin, for example `https://your-project.vercel.app` |
   | `COOKIE_SECURE` | `true` |
   | `PUBLIC_DEMO_MODE` | `true` for a seeded, public portfolio demo |
   | `SLA_RECONCILE_MINUTES` | `30` |
   | `TRUST_PROXY_HOPS` | `0`. Limits are coarse behind the proxy. Increase only with a verified proxy chain that overwrites forwarding headers. |

   The API image binds to all container interfaces. Leave `API_PORT` unset so the app uses Railway's `PORT`. The first healthy deployment must be able to reach Neon and the private Redis service. Do not run a second standalone worker with this single-replica configuration.

### 3. Vercel frontend

1. Import the repository into a **personal Hobby** project. Choose the **Next.js** preset, the repository root, `npm ci` as the install command, `npm run build` as the build command and the default Next.js output directory.
2. Under Settings → Environment Variables, set both variables for **Production**. Each is the Railway API's public HTTPS origin with no trailing slash. Redeploy after setting or changing them.

   | Vercel variable | Value |
   | --- | --- |
   | `API_ORIGIN` | Railway HTTPS origin, used by the external REST and attachment rewrite |
   | `NEXT_PUBLIC_REALTIME_ORIGIN` | The same Railway HTTPS origin, embedded in the browser build for Socket.IO |

3. Keep the provider-generated domain or update `WEB_ORIGIN` on Railway before switching to a custom domain. The production API accepts the configured frontend origin. Use separate environments for authenticated previews, or omit their API variables. Leave external rewrite caching disabled for the authenticated API.
4. From the Vercel origin, check `/api/health` and `/api/docs`. Open the public demo in a private browser window. Check that it can read the fictional tickets and articles, while write controls are unavailable. Privately sign in as a staff user in a separate session, modify a fictional demo ticket, and confirm that the visitor sees the update. Check DevTools for a direct Railway WebSocket connection and an HTTP-only, Secure session cookie scoped to the Vercel host. With a private account, upload and download a test attachment near the size limit and verify it remains available after an API redeploy.

### Public demo permissions

The optional **Explore read-only demo** entry point signs visitors in as the fixed seeded employee for 30 minutes. It does not publish a password. The API enforces employee scope, denies all demo mutations, hides attachment metadata and denies downloads. Private staff and other employee accounts retain the existing workflows. Keep the seed password and all private accounts out of the portfolio README. Treat demo-owned tickets and employee-published knowledge articles in this deployment as public. Use a separate database for anything confidential.

The API uses in-memory request limits on one replica. A public demo or provider outage can still exhaust a usage allowance. Keep the dedicated project on Free, monitor both dashboards, and turn off `PUBLIC_DEMO_MODE` to revoke anonymous access if needed. Local Docker and the existing GitHub Actions checks remain available.
