import { pool } from "../db/pool.js";
import { buildReconcileJob } from "./factory.js";

buildReconcileJob()
  .run()
  .then((r) => console.info("reconcile finished", r))
  .catch((err: unknown) => {
    console.error("reconcile failed:", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => pool.end());