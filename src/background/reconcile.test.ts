import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../db/pool.js";
import { deriveTenantState } from "../domain/reconcile.js";
import { cleanup, createTenant, ensureTinyPlan } from "../test/helpers.js";
import type { Alerter, JobAlert } from "./alert.js";
import { ReconcileJob } from "./reconcileJob.js";
import { isRetryableStripeError, withRetry } from "./retry.js";
import { msUntilNext } from "./schedule.js";
import type { SubscriptionSnapshot, SubscriptionSource } from "./subscriptionSource.js";

const PRO = "price_test_pro";

class FakeSource implements SubscriptionSource {
  constructor(private readonly subs: SubscriptionSnapshot[] | Error) {}
  async fetchAll(): Promise<SubscriptionSnapshot[]> {
    if (this.subs instanceof Error) throw this.subs;
    return this.subs;
  }
}
class CapturingAlerter implements Alerter {
  readonly alerts: JobAlert[] = [];
  async send(a: JobAlert): Promise<void> {
    this.alerts.push(a);
  }
}

async function tenantWithCustomer(plan: string, status = "active"): Promise<{ id: string; cus: string }> {
  const id = await createTenant(plan, status);
  const cus = `cus_test_${randomUUID()}`;
  await pool.query("UPDATE tenants SET stripe_customer_id = $2 WHERE id = $1", [id, cus]);
  return { id, cus };
}
async function stateOf(id: string): Promise<string> {
  const { rows } = await pool.query<{ s: string }>(
    "SELECT plan_id || '/' || status AS s FROM tenants WHERE id = $1",
    [id],
  );
  return rows[0]?.s ?? "missing";
}
const job = (src: SubscriptionSource, alerter: Alerter = new CapturingAlerter()): ReconcileJob =>
  new ReconcileJob(pool, src, PRO, alerter);

beforeAll(ensureTinyPlan);
afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe("deriveTenantState", () => {
  it("prefers active pro over past_due and canceled", () => {
    expect(deriveTenantState(["canceled", "past_due", "active"])).toEqual({ planId: "pro", tenantStatus: "active" });
    expect(deriveTenantState(["canceled", "past_due"])).toEqual({ planId: "pro", tenantStatus: "past_due" });
    expect(deriveTenantState(["canceled"])).toEqual({ planId: "free", tenantStatus: "active" });
    expect(deriveTenantState([])).toEqual({ planId: "free", tenantStatus: "active" });
  });
});

describe("reconcile job", () => {
  it("downgrades a tenant Stripe no longer has as active (missed deleted webhook)", async () => {
    const t = await tenantWithCustomer("pro");
    const r = await job(new FakeSource([])).run({ customerIds: [t.cus] });
    expect(r).toEqual({ checked: 1, driftFixed: 1 });
    expect(await stateOf(t.id)).toBe("free/active");
  });

  it("upgrades a tenant Stripe says is active (missed checkout webhook)", async () => {
    const t = await tenantWithCustomer("free");
    const src = new FakeSource([{ customerId: t.cus, status: "active", priceIds: [PRO] }]);
    await job(src).run({ customerIds: [t.cus] });
    expect(await stateOf(t.id)).toBe("pro/active");
  });

  it("is a no-op when already in sync", async () => {
    const t = await tenantWithCustomer("pro");
    const src = new FakeSource([{ customerId: t.cus, status: "active", priceIds: [PRO] }]);
    expect(await job(src).run({ customerIds: [t.cus] })).toEqual({ checked: 1, driftFixed: 0 });
  });

  it("ignores subscriptions for other prices", async () => {
    const t = await tenantWithCustomer("free");
    const src = new FakeSource([{ customerId: t.cus, status: "active", priceIds: ["price_other"] }]);
    await job(src).run({ customerIds: [t.cus] });
    expect(await stateOf(t.id)).toBe("free/active");
  });

  it("records a failed run and alerts when the source fails", async () => {
    const alerter = new CapturingAlerter();
    await expect(job(new FakeSource(new Error("stripe down")), alerter).run({ customerIds: [] })).rejects.toThrow("stripe down");
    expect(alerter.alerts).toHaveLength(1);
    const { rows } = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM job_runs WHERE status = 'failed' AND error = 'stripe down'",
    );
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(1);
  });
});

describe("withRetry", () => {
  const fast = { attempts: 3, baseDelayMs: 1, sleep: async (): Promise<void> => undefined };

  it("retries retryable errors then succeeds", async () => {
    let calls = 0;
    const out = await withRetry(async () => {
      if (++calls < 3) throw new Error("transient");
      return "ok";
    }, { ...fast, isRetryable: () => true });
    expect(out).toBe("ok");
    expect(calls).toBe(3);
  });

  it("does not retry non-retryable errors", async () => {
    let calls = 0;
    await expect(withRetry(async () => { calls++; throw new Error("fatal"); }, { ...fast, isRetryable: () => false })).rejects.toThrow("fatal");
    expect(calls).toBe(1);
  });

  it("gives up after the attempt limit", async () => {
    let calls = 0;
    await expect(withRetry(async () => { calls++; throw new Error("x"); }, { ...fast, isRetryable: () => true })).rejects.toThrow("x");
    expect(calls).toBe(3);
  });

  it("treats plain errors as non-retryable Stripe errors", () => {
    expect(isRetryableStripeError(new Error("x"))).toBe(false);
  });
});

describe("msUntilNext", () => {
  it("schedules today if the hour is ahead, tomorrow if passed", () => {
    expect(msUntilNext(new Date("2026-11-08T01:00:00Z"), 2)).toBe(3_600_000);
    expect(msUntilNext(new Date("2026-11-08T03:00:00Z"), 2)).toBe(23 * 3_600_000);
    expect(msUntilNext(new Date("2026-11-08T02:00:00Z"), 2)).toBe(24 * 3_600_000);
  });
});