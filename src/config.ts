import "dotenv/config";
import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  APP_BASE_URL: z.string().url().default("http://localhost:8000"),

  STRIPE_SECRET_KEY: z.string().startsWith("sk_test_", "Test mode keys only"),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),
  STRIPE_PRO_PRICE_ID: z.string().startsWith("price_"),

  ALERT_WEBHOOK_URL: z
    .string()
    .url()
    .optional()
    .or(z.literal(""))
    .transform((v) => (v === "" ? undefined : v)),
  RECONCILE_HOUR_UTC: z.coerce.number().int().min(0).max(23).default(2),
});

export type Config = Readonly<z.infer<typeof EnvSchema>>;

function loadConfig(): Config {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join(",")}: ${i.message}`);
        throw new Error(`Invalid environment:\n${issues.join("\n")}`);
    }
    return Object.freeze(parsed.data);
}

export const config: Config = loadConfig();

