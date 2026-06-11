import { z } from "zod";
import "dotenv/config";

const schema = z.object({
  NODE_ENV: z.enum(["development", "staging", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  PUBLIC_BASE_URL: z.string().url(),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),

  SELLDONE_API_BASE: z.string().url().default("https://api.selldone.com/v1"),
  SELLDONE_SHOP_ID: z.string().min(1),
  SELLDONE_API_KEY: z.string().min(1),
  SELLDONE_WEBHOOK_SECRET: z.string().min(16),

  PROVIDER: z.enum(["bitpay", "paygate", "oxapay", "payram"]).default("bitpay"),
  PROVIDER_API_BASE: z.string().url(),
  PROVIDER_API_KEY: z.string().min(1),
  PROVIDER_WEBHOOK_SECRET: z.string().min(16),

  DISCLOSURE_TEXT: z.string().min(10).default(
    "Settlement via digital asset processor."
  ),

  PAYMENTS_ENABLED: z.coerce.boolean().default(true),
});

export const config = schema.parse(process.env);
