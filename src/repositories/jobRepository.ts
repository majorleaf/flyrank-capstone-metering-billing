
import type { PoolClient } from "pg";

export interface StripeTenant {
    readonly id: string;
    readonly status: string;
    readonly planId: string;
    readonly customerId: string;
}

export async function trylock(client: PoolClient, key: number): Promise<boolean> {
    const { rows } = await client.query<{ locked: boolean}>(
        "SELECT pg_try_advisory_lock($1) AS locked",
        [key],
    );
    return rows[0]?.locked === true;
} 

export async function unlock(client: PoolClient, key: number): Promise<void> {
    await client.query("SELECT pg_advisory_unlock($1)", [key]);
}

export async function startRun(client: PoolClient, job: string): Promise<string> {
 const { rows } = await client.query<{ id: string}>(
    "INSERT INTO job_runs (job, status) VALUES ($1, 'running') RETURNING id",
    [job],
 );
   const id = rows[0]?.id;
   if (!id) throw new Error("job_runs insert returned no row");
    return id;   
}

export async function finishRun(
    client: PoolClient,
    id: string,
    r: { status: "succeeded" | "failed"; checked: number; driftFixed: number; error: string | null },
): Promise<void> {
    await client.query(
        `UPDATE job_runs
           SET status = $2, checked = $3, drift_fixed = $4, error = $5, finished_at = now()
           WHERE id = $1`,
        [id, r.status, r.checked, r.driftFixed, r.checked, r.error],
    );
}

export async function listStripeTenants(
    client: PoolClient,
    customerIds: readonly string[] | null,
): Promise<StripeTenant[]> {
    const { rows } = await client.query<{
      id: string;
      plan_id: string;
      status: string;
      stripe_customer_id: string;
    }>(
       `SELECT id, plan_id, status, stripe_customer_id
         FROM tenants
         WHERE stripe_customer_id IS NOT NULL
          AND ($1::text[] IS NULL OR stripe_customer_id = ANY($1::text[]))`,
        [customerIds ? [...customerIds] : null],
    );
    return rows.map((r) => ({
        id: r.id,
        planId: r.plan_id,
        status: r.status,
        customerId: r.stripe_customer_id,
    }));
}