// src/jobs/factory.ts
import { stripe } from "../billing/stripeClient.js";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { WebhookAlerter } from "./alert.js";
import { ReconcileJob } from "./reconcileJob.js";
import { isRetryableStripeError } from "./retry.js";
import { StripeSubscriptionSource } from "./subscriptionSource.js";

export function buildReconcileJob(): ReconcileJob {
  const source = new StripeSubscriptionSource(stripe, {
    attempts: 4,
    baseDelayMs: 1000,
    isRetryable: isRetryableStripeError,
  });
  return new ReconcileJob(pool, source, config.STRIPE_PRO_PRICE_ID, new WebhookAlerter(config.ALERT_WEBHOOK_URL));
}