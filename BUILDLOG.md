# BUILDLOG.md

AI-usage log for the Usage Metering & Billing Engine. Tool: Claude, used as a step-by-step pair-programming partner. The AI drafted code in slices; I typed or pasted it, ran it, debugged it, tested it and committed it. Entries marked **[mine]** are things I wrote or decided myself. **Edit any line that isn't true for you; delete rather than keep something you can't defend.**

## 1. How I used AI

| Area | AI role | My role |
|---|---|---|
| Design decisions | Proposed options with trade-offs | Chose: UTC calendar-month period, inclusive boundary (`used + requested <= limit`), 429 for quota and 402 for non-active tenants, `X-Tenant-Id` header, zod validation, cached tokens counted inside input tokens, pinned prices, Stripe status mapping |
| Schema (`001_init.sql`) | Drafted | Ran it, verified tables, reset volumes when needed |
| `config.ts`, `pool.ts` | Drafted | Wired up; made Stripe vars required in Phase 3 |
| `MeterService`, repositories, `quotaService`, `usageService` | Drafted in slices | Typed and ran each slice; fixed my own transcription errors |
| `pricing.ts` + tests | Drafted | Ran the tests and the mutation check |
| HTTP layer, billing, webhooks | Drafted | Wired `server.ts` / `app.ts`, debugged mounting and file names |
| Migration runner + seed | Drafted | Ran, fixed path bug, did the fresh-clone run |
| Background job (`src/background/`) | Drafted | Ran, debugged, asked for file-by-file explanation, collected live evidence |
| Vitest integration tests | Drafted | Ran, fixed failures, ran the lock mutation check |
| README, EVIDENCE, BUILDLOG | Drafted | Reviewed, corrected and filled with real output |
| Stripe setup | Walked through steps | Created sandbox, product, price, CLI login |

## 2. Where the AI was wrong or unhelpful

1. **Ignored the collaboration request.** Early replies dumped full code and a multi-step plan after I asked to build step by step. I pushed back and it corrected.
2. **Wrong claim about config.** It said a strict zod schema would reject placeholder Stripe values. It would not (`sk_test_replace_me` starts with `sk_test_`). It corrected itself.
3. **Over-complicated the compose filename.** The `capstone.yml` vs `capstone.yaml` warning confused me. `.yml` and `.yaml` are the same format. I kept `docker-compose.yml`.
4. **Placeholder id.** First `record()` stored `eventId: "pending"` in the snapshot, so replays failed Probe 1. Fixed by generating the UUID with `randomUUID()` before the insert.
5. **Ambiguous instruction.** "Replace `RecordUsageInput`/`RecordUsageResult`" in `types.ts` made me think `UsageType` should go. The whole file was re-posted.
6. **Wrong test prediction.** It predicted the "rounds half up" test would also fail when I changed the cached price. It stayed green: a test only guards what it asserts.
7. **Incomplete lock prediction.** It predicted only the quota-race test would fail without `FOR UPDATE`. The concurrent-retry test failed too (raw unique-constraint error). The lock does two jobs.
8. **Status mapping correction.** It first said a "canceled but not deleted" state sets tenant status `canceled`. Stripe sends `canceled` together with `deleted`, so that state never exists alone. The `canceled` CHECK value is unused.
9. **zod v4 API.** It generated `import { ZodError } from "zod"`, which failed on my version. Fixed with `z.ZodError`.
10. **File names it assumed.** It referred to `errors.ts`, `webhooks.ts`, `webhookService.ts`; mine are `error.ts`, `webhook.ts`, `webhookServices.ts`. I matched imports to disk.
11. **Seed tenant id.** The tenant id I ended up with (`0000...0001`) failed zod's UUID check (no valid version digit). The AI's version of the id was valid; mine was not. Changed to `00000000-0000-4000-8000-000000000001`.
12. **Migration path.** The runner resolved `src/db/migrations` instead of the project-root `migrations/` (my copy dropped a `../`).
13. **Fragile shell quoting** for psql one-liners; replaced with simpler commands.
14. **Background job was too large to defend at first.** I asked for a file-by-file explanation and a simpler option. I kept the full version after the walkthrough.
15. **Several "paste these" messages assumed state I didn't have** (a missing `reconcile.ts`, an empty test file, WSL without network). I reported each and it adjusted.

## 3. Bugs I introduced (caught by tooling, not the AI)

| Bug | Caught by | Fix |
|---|---|---|
| `INSERT` column list vs `VALUES` count mismatch (several rounds) | Postgres at runtime; `tsx` does not type-check and SQL is a string | Rewrote the query on one line; counted columns, placeholders, values |
| `idempotencyKey` reached the DB as null | `NOT NULL` constraint | Fixed property name |
| `input.type` typed `string` | `tsc` | Corrected `RecordUsageInput` to `UsageType` |
| `asserWithinQuota` typo; stale `sumUsage` signature | `tsc` | Renamed; fixed signature |
| `sripe_customer_id` typo in SQL | Postgres error on first checkout call | Fixed column name; `grep -rn sripe src` |
| 404 handler at module top level | `tsc` | Moved inside `createApp` |
| `"err.message"` string literal; `quota_exceeeded`; `idemptency_key_reused` | Manual curl, then the automated test | Fixed in `errorHandler.ts` |
| `app.listen(0, resolve)` type error | `tsc` | Wrapped callback; first edit had not saved |
| `server.ts` exited silently with code 0 | Exit-code check | Added the missing `listen` call |
| Webhook route returned 404 | curl | Router not wired in running server; fixed wiring and restarted |
| `migrate.ts` resolved `src/db/migrations` | `ENOENT` | Fixed to `../../migrations` |
| Seed tenant id rejected by UUID validation | `/usage` returned 400 | Changed to a valid v4-style id |
| `002_job_runs.sql` syntax error | `npm run migrate` | Rewrote the file |
| `tryLock` declared as `trylock`; `StripeTenant` missing `status` | `tsc` / editor | Renamed; added field |
| `ALERT_WEBHOOK_URL`, `RECONCILE_HOUR_UTC` missing from `config.ts` | `tsc` | Added to the schema |
| `finishRun` bound 6 parameters for 5 placeholders | Vitest (`bind message supplies 6 parameters`) | Fixed the query call; failed-run test then passed |
| `deriveTenantState` returned `free` for an active subscription | Vitest | Fixed the status mapping |
| `src/background/reconcile.ts` missing | `npm run reconcile` (module not found) | Created it |
| `reconcile.test.ts` had no tests (empty save) | Vitest ("No test suite found") | Re-saved the full file |

The `quota_exceeeded` typo survived two manual curl checks and was caught by the first automated assertion.

## 4. Environment problems (not code)

- Port 5432 already in use: moved host port to 5433.
- `.env` credentials changed after the volume existed: needed `docker compose down -v`.
- Postgres "starting up" errors: added a `pg_isready` wait loop and `npm run db:wait`.
- `esbuild` platform mismatch from installing in Windows and running in WSL: reinstalled `node_modules`, then stuck to one shell.
- WSL had no network (ping to 8.8.8.8 failed): installed the Stripe CLI on Windows via winget instead.
- `stripe` not recognized after install: refreshed PATH in the session.
- CLI 1.54 requires `--events` for `stripe listen`; `stripe events resend` needs a running listener.
- Confused `prod_` with `price_`: config rejects `prod_` by design.
- Picked the correct environment (student sandbox, not Test mode) during `stripe login`.

## 5. Security notes

- I pasted Stripe CLI output into chat that contained a customer name and school email, and a `whsec_` signing secret. Test-mode only, but treated as exposed. None of it is committed. The webhook secret can be rotated by re-running `stripe login`.
- `git log --all --oneline -- .env` printed nothing; `git check-ignore .env` printed `.env`.
- Live-key guard: `config.ts` rejects any `STRIPE_SECRET_KEY` not starting with `sk_test_`.
- Logs record ids, types and outcomes only. No keys, signatures or customer data.

## 6. Verification I ran myself

- **Probe 1:** same key twice gives one row and the same `eventId` (script, tests, and HTTP).
- **Probe 2:** boundary at limit 3 and over HTTP at limit 2 (429 with `Retry-After`); a replay at the boundary returns the original success.
- **Probe 3:** Free to Pro via replayed `checkout.session.completed`; `/usage` limit went 1000 to 50000.
- **Probe 4:** forged signature gives 400 with the tenant unchanged; replay gives `outcome: 'duplicate'` and one `stripe_events` row.
- **Probe 5:** 19,000 micros for the cached and reasoning case.
- **Mutation checks:** cached price 250,000 to 300,000 failed with `expected 19200n to be 19000n`. Removing `FOR UPDATE` failed 2 tests; restored, all pass.
- **Fresh clone:** `docker compose down -v`, `up -d`, `migrate` (`applied 001_init.sql`), `seed`, then `/usage` returned the demo tenant on Free limits.
- **Background job, drift repair:** demo tenant on Free linked to a customer with an active Pro subscription; `npm run reconcile` logged `drift fixed free/active to pro/active`, `job_runs` showed `succeeded`, 1 checked, 1 fixed.
- **Background job, failure alert:** `STRIPE_SECRET_KEY=sk_test_invalid npm run reconcile` printed `JOB ALERT`, exit code 1, and wrote a `failed` `job_runs` row.
- **Automated:** 32 tests passing across 4 files.

## 7. Known limitations (documented, not fixed)

- Tenant identity is trusted from `X-Tenant-Id`; production would use API keys.
- Out-of-order Stripe events can overwrite newer state (needs a `last_event_created` column).
- Two subscriptions for one tenant are not modelled in the webhook path; the reconcile job keeps the tenant on Pro while any is active.
- Reconciliation repairs `tenants` only, not the `subscriptions` mirror table.
- Tokens are simulated; no model is called.
- No invoicing, proration or overage billing.

## 8. Things I can explain line by line

- The `UNIQUE (tenant_id, idempotency_key)` constraint and why the lock comes first.
- Why the quota check sits after the idempotency lookup.
- Why `bigint` and integer micros are used, and where rounding happens.
- Why the webhook route uses `express.raw()` before `express.json()`.
- Why the dedup insert and the plan update share one transaction.
- What the reconcile job compares, and why it takes an advisory lock.