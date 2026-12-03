import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { buildReconcileJob } from "./factory.js";
import { msUntilNext } from "./schedule.js";

const job = buildReconcileJob();
let timer: NodeJS.Timeout | undefined;
let stopping = false;

function schedule(): void {
  if (stopping) return;
  const delay = msUntilNext(new Date(), config.RECONCILE_HOUR_UTC);
  console.info("reconcile scheduled", { inMs: delay });
  timer = setTimeout(() => void tick(), delay);
}

async function tick(): Promise<void> {
  try {
    console.info("reconcile finished", await job.run());
  } catch (err: unknown) {
    // already alerted and recorded by the job
    console.error("reconcile run failed", { message: err instanceof Error ? err.message : String(err) });
  } finally {
    schedule();
  }
}

function stop(): void {
  stopping = true;
  if (timer) clearTimeout(timer);
  void pool.end();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
schedule();