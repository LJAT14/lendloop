# Running LendLoop in production

The take-home runs end to end on free tiers. Running it for real neighbourhoods would mean changes in seven areas, listed roughly in the order I would do them.

## 1. Environments and deployment

- **Separate dev, staging and production** Convex deployments (`npx convex deploy` from CI), Clerk instances, and n8n instances. Each has its own secrets.
- **Next.js** on Vercel (or AWS Amplify, or a container on ECS), with `CONVEX_DEPLOY_KEY` in CI so a deploy pushes Convex functions and the frontend together.
- **CI** on every pull request: `npm run typecheck`, `npm test`, `npm run build`, and a check that `convex/_generated` is up to date. Use preview deployments for review.
- **Clerk production instance** on the real domain, with bot protection on sign-up and the `convex` JWT template recreated there.

## 2. n8n

- **Pin the image version** (`N8N_IMAGE_TAG`) and upgrade on purpose, after testing the workflows on staging.
- **Postgres instead of SQLite** for n8n's database, with daily backups. Back up `N8N_ENCRYPTION_KEY` separately: without it, stored credentials cannot be read.
- **TLS in front of n8n** (a reverse proxy or a load balancer). Expose only `/webhook/*` publicly. Put the editor behind SSO or a VPN. Remove `N8N_SECURE_COOKIE=false`.
- **Queue mode** (Redis plus worker containers) once volume grows, so a slow SMTP server cannot hold up webhooks.
- On AWS this maps to ECS Fargate for n8n and its workers, RDS Postgres, ElastiCache Redis, an ALB with ACM certificates, and Secrets Manager for the env values.

## 3. Secrets

- Keep all secrets in a secret manager (Vercel/Convex env plus AWS Secrets Manager or Doppler for n8n), never in files on servers.
- **Rotation without downtime.** Today each side checks one secret. For rotation, `verify` should accept either a current or a previous secret (`LENDLOOP_*_SECRET_PREVIOUS`) for an overlap window: add the new secret on the verifying side, switch the signing side, then remove the old one. This is a small change in `lib/hmac.ts` and in the two n8n verify nodes.
- Rotate on a schedule and immediately after anyone with access leaves.

## 4. Email

- A transactional provider (Postmark, SES or Resend) instead of a plain SMTP account, with SPF, DKIM and DMARC on the sending domain.
- Handle bounces and complaints: stop emailing addresses that bounce, and record that on the user.
- Notification preferences in the app (for example, opting out of everything except overdue reminders), checked before an event is queued.

## 5. Observability and operations

- Stream Convex logs to a log platform (Axiom, Datadog). Alert when the number of `failed` outbox events rises above zero, and when deliveries stay `pending` for longer than the retry schedule.
- An uptime check on Convex `GET /health` and on the n8n webhook. Enable n8n's Prometheus metrics (`N8N_METRICS=true`).
- Send the error-workflow alert to an on-call channel (Slack or PagerDuty) as well as email.
- A short runbook covering how to retry failed events (Admin tab), how to re-run the overdue workflow safely (it is idempotent per day), and how to rotate a secret.

## 6. Data protection and privacy

- **Retention:** a Convex cron that deletes `automationActivity` and delivered `outboundEvents` older than, say, 90 days, and failed events once resolved.
- **Account deletion:** a Clerk `user.deleted` webhook (itself signature-verified) that anonymises the user row, keeping loan history as "Former member", as `userSummary` already does. Also sync email and name changes from Clerk webhooks instead of only at sign-in.
- **Data subject requests:** an export of a user's listings and loans.
- A privacy policy and data processing agreements with each processor (Clerk, Convex, the email provider, the n8n host), listing what each one holds.
- **Content:** the listing description warns against personal details, but production would also need a report button and an admin moderation queue.

## 7. Scale and abuse

- **Rate limits** on `requests.create` and `tools.create`, per user and per IP, for example with the Convex rate-limiter component.
- **Pagination.** Queries currently cap results with `take(100/200)`. Switch them to `usePaginatedQuery`.
- **Denormalise availability.** `isOnLoan` runs a query per tool. Storing `currentLoanId` on the tool, kept up to date by the request mutations, makes browse a single indexed read. Add search and location (neighbourhood or postcode radius) as the catalogue grows.
- **Tests at more levels:** `convex-test` for the access rules in each mutation, and Playwright end-to-end tests for the main flows against a staging deployment with n8n and Mailpit.
- **Stricter replay protection:** remember inbound signatures for 5 minutes and reject repeats. The endpoints are already safe to repeat, but this closes the window completely.
