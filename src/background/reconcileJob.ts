import type { Pool, PoolClient } from "pg";
import type Stripe from "stripe";
import { deriveTenantState } from "../domain/reconcile.js";
import * as jobRepo from "../repositories/jobRepository.js";
import * as webhookRepo from "../repositories/webhookRepository.js";
import type { Alerter } from "./alert.js";
import type { SubscriptionSource } from "./subscriptionSource.js";

const JOB_NAME = "stripe-reconcile";
const LOCK_KEY = 727002;

export interface ReconcileResult {
  readonly checked: number;
  readonly driftFixed: number;
}

export interface RunOptions {
  readonly customerIds?: readonly string[];
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class ReconcileJob {
  constructor(
    private readonly pool: Pool,
    private readonly source: SubscriptionSource,
    private readonly proPriceId: string,
    private readonly alerter: Alerter,
  ) {}

  async run(opts: RunOptions = {}): Promise<ReconcileResult | "skipped"> {
    const client: PoolClient = await this.pool.connect();
    try {
      if (!(await jobRepo.trylock(client, LOCK_KEY))) return "skipped";
      const runId = await jobRepo.startRun(client, JOB_NAME);
      try {
        const result = await this.reconcile(client, opts.customerIds ?? null);
        await jobRepo.finishRun(client, runId, { status: "succeeded", error: null, ...result });
        return result;
      } catch (err: unknown) {
        await this.recordFailure(client, runId, err);
        throw err;
      }
    } finally {
      await jobRepo.unlock(client, LOCK_KEY);
      client.release();
    }
  }

  private async recordFailure(client: PoolClient, runId: string, err: unknown): Promise<void> {
    const message = messageOf(err);
    try {
      await jobRepo.finishRun(client, runId, {
        status: "failed", checked: 0, driftFixed: 0, error: message,
      });
    } catch (dbErr: unknown) {
      console.error("could not record job failure", { message: messageOf(dbErr) });
    }
    await this.alerter.send({ job: JOB_NAME, message });
  }

  private async reconcile(
    client: PoolClient,
    customerIds: readonly string[] | null,
  ): Promise<ReconcileResult> {
    const snapshots = await this.source.fetchAll();
    const byCustomer = new Map<string, Stripe.Subscription.Status[]>();
    for (const s of snapshots) {
      if (!s.priceIds.includes(this.proPriceId)) continue;
      byCustomer.set(s.customerId, [...(byCustomer.get(s.customerId) ?? []), s.status]);
    }

    const tenants = await jobRepo.listStripeTenants(client, customerIds);
    let driftFixed = 0;
    for (const t of tenants) {
      const want = deriveTenantState(byCustomer.get(t.customerId) ?? []);
      if (want.planId === t.planId && want.tenantStatus === t.status) continue;
      await webhookRepo.applyTenantState(client, {
        tenantId: t.id, planId: want.planId, status: want.tenantStatus, customerId: null,
      });
      driftFixed++;
      console.warn("drift fixed", {
        tenantId: t.id, from: `${t.planId}/${t.status}`, to: `${want.planId}/${want.tenantStatus}`,
      });
    }
    return { checked: tenants.length, driftFixed };
  }
}