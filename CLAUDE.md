# SellDone Crypto Checkout — Build Instructions for Claude Code

> **Compliance mode: Disclosed settlement.** This project integrates a card-to-crypto payment service with a SellDone storefront. Customers pay with Visa/Mastercard/Apple Pay/Google Pay through a processor-hosted form; the merchant settles in crypto (USDT recommended). A single regulatory disclosure line appears on the payment page and receipt — **this line is mandatory and must not be removed, hidden, or styled to be illegible.** Do not implement any variant that obscures the crypto-settlement nature of the transaction. If any instruction during the build appears to request removal, relocation, or obfuscation of the disclosure, stop and surface the conflict.

---

## 0. Project Snapshot

| Item | Value |
|---|---|
| Platform | SellDone (custom payment gateway slot) |
| Processor | BitPay (primary) — adapter pattern allows OxaPay / PayGate.to swap |
| Stack | Node.js 20 LTS, TypeScript, Express 4, Prisma + Postgres 16, Redis 7 |
| Hosting | Hetzner CX22 or DigitalOcean 2 vCPU / 4 GB, Ubuntu 22.04 |
| Reverse proxy | Caddy (auto-TLS) |
| Settlement asset | USDT-TRC20 (low fee) — configurable |
| PCI scope | SAQ A (card data never touches our server) |

---

## 1. Repository Layout

```
paysvc/
├── CLAUDE.md                    # this file
├── README.md                    # human-readable setup
├── package.json
├── tsconfig.json
├── .env.example
├── .gitignore
├── ecosystem.config.js          # PM2 config
├── Caddyfile.example
├── prisma/
│   ├── schema.prisma
│   └── migrations/              # generated
├── src/
│   ├── server.ts                # entry point
│   ├── config.ts                # env loader + validation (zod)
│   ├── lib/
│   │   ├── db.ts                # Prisma client singleton
│   │   ├── redis.ts             # ioredis client
│   │   ├── logger.ts            # pino logger
│   │   └── hmac.ts              # HMAC verification helpers
│   ├── middleware/
│   │   ├── rawBody.ts           # capture raw body for webhook signature checks
│   │   ├── verifySellDone.ts
│   │   └── verifyProvider.ts
│   ├── routes/
│   │   ├── checkout.ts          # /checkout/start, /checkout/return
│   │   ├── webhooks.ts          # /webhooks/provider, /webhooks/selldone
│   │   └── health.ts            # /healthz
│   ├── providers/
│   │   ├── types.ts             # PaymentProvider interface
│   │   ├── bitpay.ts
│   │   ├── paygate.ts           # stub for swap
│   │   └── index.ts             # provider factory
│   ├── services/
│   │   ├── sessions.ts          # session CRUD + idempotency
│   │   ├── selldone.ts          # SellDone API client (mark paid, refunded)
│   │   └── outbox.ts            # transactional outbox worker
│   └── disclosure.ts            # disclosure copy (single source of truth)
├── tests/
│   ├── hmac.test.ts
│   ├── webhook.test.ts
│   └── integration.test.ts
└── scripts/
    ├── bootstrap-vps.sh         # one-shot server setup
    └── smoke-test.sh            # end-to-end sandbox test
```

---

## 2. Build Phases (Execute In Order)

### Phase 1 — Scaffold and Tooling

```bash
mkdir paysvc && cd paysvc
npm init -y
npm pkg set type="module"
npm pkg set scripts.dev="tsx watch src/server.ts"
npm pkg set scripts.build="tsc"
npm pkg set scripts.start="node dist/server.js"
npm pkg set scripts.migrate="prisma migrate deploy"
npm pkg set scripts.test="vitest run"

npm i express helmet cors express-rate-limit pino pino-http dotenv zod ioredis axios @prisma/client
npm i -D typescript @types/node @types/express tsx prisma vitest @types/supertest supertest

npx tsc --init --target ES2022 --module ESNext --moduleResolution Bundler --strict --esModuleInterop --resolveJsonModule --outDir dist --rootDir src
npx prisma init --datasource-provider postgresql
```

Create `.gitignore`:

```
node_modules/
dist/
.env
.env.local
*.log
.DS_Store
```

### Phase 2 — Environment Schema

`src/config.ts`:

```ts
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

  PROVIDER: z.enum(["bitpay", "paygate", "oxapay"]).default("bitpay"),
  PROVIDER_API_BASE: z.string().url(),
  PROVIDER_API_KEY: z.string().min(1),
  PROVIDER_WEBHOOK_SECRET: z.string().min(16),

  DISCLOSURE_TEXT: z.string().min(10).default(
    "Settlement via digital asset processor."
  ),

  PAYMENTS_ENABLED: z.coerce.boolean().default(true),
});

export const config = schema.parse(process.env);
```

`.env.example`:

```
NODE_ENV=development
PORT=3000
PUBLIC_BASE_URL=https://pay.example.com

DATABASE_URL=postgresql://paysvc:changeme@localhost:5432/paysvc
REDIS_URL=redis://localhost:6379

SELLDONE_API_BASE=https://api.selldone.com/v1
SELLDONE_SHOP_ID=shop_xxx
SELLDONE_API_KEY=sd_live_xxx
SELLDONE_WEBHOOK_SECRET=replace_with_32_byte_hex

PROVIDER=bitpay
PROVIDER_API_BASE=https://test.bitpay.com
PROVIDER_API_KEY=bp_xxx
PROVIDER_WEBHOOK_SECRET=replace_with_32_byte_hex

DISCLOSURE_TEXT="Settlement via digital asset processor."
PAYMENTS_ENABLED=true
```

### Phase 3 — Database Schema

`prisma/schema.prisma`:

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Session {
  id              String   @id @default(uuid())
  selldoneOrder   String   @unique
  shopId          String
  amountFiat      Decimal  @db.Decimal(12,2)
  currency        String
  provider        String
  providerSession String?
  status          SessionStatus @default(pending)
  customerEmail   String?
  rawPayload      Json
  createdAt       DateTime @default(now())
  paidAt          DateTime?
  events          WebhookEvent[]
  outbox          OutboxJob[]

  @@index([status, createdAt])
}

enum SessionStatus {
  pending
  paid
  failed
  expired
  refunded
  underpaid
}

model WebhookEvent {
  id           String   @id @default(uuid())
  sessionId    String?
  session      Session? @relation(fields: [sessionId], references: [id])
  provider     String
  eventId      String
  eventType    String
  signatureOk  Boolean
  body         Json
  receivedAt   DateTime @default(now())

  @@unique([provider, eventId])
}

model OutboxJob {
  id          String   @id @default(uuid())
  sessionId   String
  session     Session  @relation(fields: [sessionId], references: [id])
  jobType     String   // "selldone_mark_paid" | "selldone_mark_refunded"
  payload     Json
  attempts    Int      @default(0)
  nextRunAt   DateTime @default(now())
  completedAt DateTime?
  lastError   String?

  @@index([completedAt, nextRunAt])
}
```

Then:

```bash
npx prisma migrate dev --name init
```

### Phase 4 — Core Libraries

`src/lib/db.ts`:

```ts
import { PrismaClient } from "@prisma/client";
export const db = new PrismaClient({ log: ["warn", "error"] });
```

`src/lib/redis.ts`:

```ts
import Redis from "ioredis";
import { config } from "../config.js";
export const redis = new Redis(config.REDIS_URL);
```

`src/lib/logger.ts`:

```ts
import pino from "pino";
import { config } from "../config.js";
export const logger = pino({
  level: config.NODE_ENV === "production" ? "info" : "debug",
  redact: ["req.headers.authorization", "req.headers.cookie", "*.api_key", "*.secret"],
});
```

`src/lib/hmac.ts`:

```ts
import crypto from "node:crypto";

export function hmacSha256(secret: string, body: Buffer | string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
```

### Phase 5 — Middleware

`src/middleware/rawBody.ts`:

```ts
import type { Request, Response, NextFunction } from "express";
export function rawBody(req: Request, _res: Response, next: NextFunction) {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(Buffer.from(c)));
  req.on("end", () => {
    (req as any).rawBody = Buffer.concat(chunks);
    try { req.body = JSON.parse((req as any).rawBody.toString("utf8") || "{}"); }
    catch { req.body = {}; }
    next();
  });
}
```

`src/middleware/verifySellDone.ts`:

```ts
import type { Request, Response, NextFunction } from "express";
import { hmacSha256, timingSafeEqualHex } from "../lib/hmac.js";
import { config } from "../config.js";

export function verifySellDone(req: Request, res: Response, next: NextFunction) {
  const sig = (req.headers["x-selldone-signature"] || "") as string;
  const raw = (req as any).rawBody as Buffer;
  if (!sig || !raw) return res.status(400).json({ error: "missing_signature" });
  const expected = hmacSha256(config.SELLDONE_WEBHOOK_SECRET, raw);
  if (!timingSafeEqualHex(expected, sig)) return res.status(400).json({ error: "bad_signature" });
  next();
}
```

`src/middleware/verifyProvider.ts` — same shape, uses `PROVIDER_WEBHOOK_SECRET` and the provider's signature header (BitPay: `x-signature`).

### Phase 6 — Provider Adapter

`src/providers/types.ts`:

```ts
export type ProviderEvent = {
  eventId: string;
  type: "payment_succeeded" | "payment_failed" | "payment_expired" | "payment_refunded";
  providerSessionId: string;
  amountReceived?: number;
  assetReceived?: string;
};

export interface PaymentProvider {
  name: string;
  createSession(input: {
    orderId: string;
    amount: number;
    currency: string;
    customerEmail: string;
    returnUrl: string;
    cancelUrl: string;
    disclosureText: string;
  }): Promise<{ providerSessionId: string; redirectUrl: string }>;
  verifyWebhook(headers: Record<string,string>, rawBody: Buffer): boolean;
  parseEvent(rawBody: Buffer): ProviderEvent;
}
```

`src/providers/bitpay.ts` (skeleton — fill API specifics from BitPay docs):

```ts
import axios from "axios";
import type { PaymentProvider, ProviderEvent } from "./types.js";
import { config } from "../config.js";
import { hmacSha256, timingSafeEqualHex } from "../lib/hmac.js";

export const bitpay: PaymentProvider = {
  name: "bitpay",

  async createSession({ orderId, amount, currency, customerEmail, returnUrl, cancelUrl, disclosureText }) {
    const { data } = await axios.post(
      `${config.PROVIDER_API_BASE}/invoices`,
      {
        price: amount,
        currency,
        orderId,
        buyer: { email: customerEmail },
        redirectURL: returnUrl,
        closeURL: cancelUrl,
        notificationURL: `${config.PUBLIC_BASE_URL}/webhooks/provider`,
        extendedNotifications: true,
        itemDesc: "Order " + orderId,
        // Custom copy field — disclosure rendered on hosted page
        posData: JSON.stringify({ disclosure: disclosureText }),
      },
      { headers: { "X-Accept-Version": "2.0.0", Authorization: `Bearer ${config.PROVIDER_API_KEY}` } }
    );
    return { providerSessionId: data.data.id, redirectUrl: data.data.url };
  },

  verifyWebhook(headers, rawBody) {
    const sig = (headers["x-signature"] || "") as string;
    if (!sig) return false;
    const expected = hmacSha256(config.PROVIDER_WEBHOOK_SECRET, rawBody);
    return timingSafeEqualHex(expected, sig);
  },

  parseEvent(rawBody): ProviderEvent {
    const b = JSON.parse(rawBody.toString("utf8"));
    const map: Record<string, ProviderEvent["type"]> = {
      invoice_completed: "payment_succeeded",
      invoice_failedToConfirm: "payment_failed",
      invoice_expired: "payment_expired",
      invoice_refundComplete: "payment_refunded",
    };
    return {
      eventId: b.event?.code + ":" + b.data?.id,
      type: map[b.event?.name] ?? "payment_failed",
      providerSessionId: b.data?.id,
      amountReceived: b.data?.amountPaid,
      assetReceived: b.data?.transactionCurrency,
    };
  },
};
```

`src/providers/index.ts`:

```ts
import { bitpay } from "./bitpay.js";
import { config } from "../config.js";
import type { PaymentProvider } from "./types.js";

const providers: Record<string, PaymentProvider> = { bitpay };
export const provider: PaymentProvider = providers[config.PROVIDER]
  ?? (() => { throw new Error(`Unknown provider: ${config.PROVIDER}`); })();
```

### Phase 7 — Services

`src/services/sessions.ts`:

```ts
import { db } from "../lib/db.js";
import { provider } from "../providers/index.js";
import { config } from "../config.js";

export async function createCheckoutSession(input: {
  orderId: string; shopId: string; amount: number; currency: string;
  customerEmail: string; returnUrl: string; cancelUrl: string; rawPayload: unknown;
}) {
  // Idempotency: same order_id returns existing session
  const existing = await db.session.findUnique({ where: { selldoneOrder: input.orderId } });
  if (existing && existing.status === "pending" && existing.providerSession) {
    // Could re-fetch redirect URL from provider; for simplicity store it in payload
    return existing;
  }

  const providerResp = await provider.createSession({
    orderId: input.orderId,
    amount: input.amount,
    currency: input.currency,
    customerEmail: input.customerEmail,
    returnUrl: `${config.PUBLIC_BASE_URL}/checkout/return?order=${input.orderId}`,
    cancelUrl: input.cancelUrl,
    disclosureText: config.DISCLOSURE_TEXT,
  });

  return db.session.upsert({
    where: { selldoneOrder: input.orderId },
    create: {
      selldoneOrder: input.orderId,
      shopId: input.shopId,
      amountFiat: input.amount,
      currency: input.currency,
      provider: provider.name,
      providerSession: providerResp.providerSessionId,
      customerEmail: input.customerEmail,
      rawPayload: input.rawPayload as any,
    },
    update: { providerSession: providerResp.providerSessionId },
  }).then((row) => ({ ...row, redirectUrl: providerResp.redirectUrl }));
}
```

`src/services/selldone.ts`:

```ts
import axios from "axios";
import { config } from "../config.js";

export async function markOrderPaid(orderId: string, paymentRef: string, paidAt: Date) {
  await axios.patch(
    `${config.SELLDONE_API_BASE}/shops/${config.SELLDONE_SHOP_ID}/orders/${orderId}`,
    {
      status: "paid",
      payment_reference: paymentRef,
      paid_at: paidAt.toISOString(),
      gateway: "card-checkout",
    },
    { headers: { Authorization: `Bearer ${config.SELLDONE_API_KEY}` }, timeout: 10_000 }
  );
}

export async function markOrderRefunded(orderId: string) {
  await axios.patch(
    `${config.SELLDONE_API_BASE}/shops/${config.SELLDONE_SHOP_ID}/orders/${orderId}`,
    { status: "refunded" },
    { headers: { Authorization: `Bearer ${config.SELLDONE_API_KEY}` }, timeout: 10_000 }
  );
}
```

`src/services/outbox.ts`:

```ts
import { db } from "../lib/db.js";
import { markOrderPaid, markOrderRefunded } from "./selldone.js";
import { logger } from "../lib/logger.js";

const backoff = (n: number) => Math.min(3600_000, 1000 * Math.pow(4, n)); // 1s,4s,16s...max 1h

export async function drainOutbox() {
  const jobs = await db.outboxJob.findMany({
    where: { completedAt: null, nextRunAt: { lte: new Date() } },
    take: 25,
  });
  for (const job of jobs) {
    try {
      if (job.jobType === "selldone_mark_paid") {
        const p = job.payload as any;
        await markOrderPaid(p.orderId, p.paymentRef, new Date(p.paidAt));
      } else if (job.jobType === "selldone_mark_refunded") {
        const p = job.payload as any;
        await markOrderRefunded(p.orderId);
      }
      await db.outboxJob.update({ where: { id: job.id }, data: { completedAt: new Date() } });
    } catch (err: any) {
      await db.outboxJob.update({
        where: { id: job.id },
        data: {
          attempts: { increment: 1 },
          lastError: err?.message?.slice(0, 500),
          nextRunAt: new Date(Date.now() + backoff(job.attempts)),
        },
      });
      logger.warn({ err: err?.message, jobId: job.id }, "outbox job failed");
    }
  }
}

export function startOutboxWorker() {
  setInterval(() => { drainOutbox().catch(() => {}); }, 5_000);
}
```

### Phase 8 — Routes

`src/routes/checkout.ts`:

```ts
import { Router } from "express";
import { z } from "zod";
import { rawBody } from "../middleware/rawBody.js";
import { verifySellDone } from "../middleware/verifySellDone.js";
import { createCheckoutSession } from "../services/sessions.js";
import { db } from "../lib/db.js";
import { config } from "../config.js";

const StartSchema = z.object({
  order_id: z.string().min(1),
  shop_id: z.string().min(1),
  amount: z.number().positive(),
  currency: z.string().length(3),
  customer: z.object({ email: z.string().email(), name: z.string().optional(), country: z.string().optional() }),
  items: z.array(z.any()),
  return_url: z.string().url(),
  cancel_url: z.string().url(),
});

export const checkout = Router();

checkout.post("/start", rawBody, verifySellDone, async (req, res) => {
  if (!config.PAYMENTS_ENABLED) return res.status(503).json({ error: "payments_disabled" });
  const parsed = StartSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_payload", details: parsed.error.flatten() });
  const p = parsed.data;
  const session = await createCheckoutSession({
    orderId: p.order_id, shopId: p.shop_id,
    amount: p.amount, currency: p.currency,
    customerEmail: p.customer.email,
    returnUrl: p.return_url, cancelUrl: p.cancel_url,
    rawPayload: p,
  });
  return res.json({ redirect_url: (session as any).redirectUrl });
});

checkout.get("/return", async (req, res) => {
  const orderId = String(req.query.order || "");
  if (!orderId) return res.redirect("/");
  const session = await db.session.findUnique({ where: { selldoneOrder: orderId } });
  const target = (session?.rawPayload as any)?.return_url || "/";
  return res.redirect(target);
});
```

`src/routes/webhooks.ts`:

```ts
import { Router } from "express";
import { rawBody } from "../middleware/rawBody.js";
import { provider } from "../providers/index.js";
import { db } from "../lib/db.js";
import { logger } from "../lib/logger.js";

export const webhooks = Router();

webhooks.post("/provider", rawBody, async (req, res) => {
  const raw = (req as any).rawBody as Buffer;
  const ok = provider.verifyWebhook(req.headers as Record<string,string>, raw);
  if (!ok) {
    logger.warn("provider webhook bad signature");
    return res.status(400).json({ error: "bad_signature" });
  }
  const evt = provider.parseEvent(raw);

  // Idempotent insert
  try {
    await db.webhookEvent.create({
      data: {
        provider: provider.name, eventId: evt.eventId,
        eventType: evt.type, signatureOk: true,
        body: JSON.parse(raw.toString("utf8")),
      },
    });
  } catch {
    // unique violation — already processed
    return res.status(200).json({ ok: true, duplicate: true });
  }

  const session = await db.session.findFirst({ where: { providerSession: evt.providerSessionId } });
  if (!session) return res.status(200).json({ ok: true, unknown: true });

  if (evt.type === "payment_succeeded") {
    await db.$transaction([
      db.session.update({ where: { id: session.id }, data: { status: "paid", paidAt: new Date() } }),
      db.outboxJob.create({
        data: {
          sessionId: session.id,
          jobType: "selldone_mark_paid",
          payload: { orderId: session.selldoneOrder, paymentRef: evt.providerSessionId, paidAt: new Date() },
        },
      }),
    ]);
  } else if (evt.type === "payment_failed" || evt.type === "payment_expired") {
    await db.session.update({ where: { id: session.id }, data: { status: evt.type === "payment_failed" ? "failed" : "expired" } });
  } else if (evt.type === "payment_refunded") {
    await db.$transaction([
      db.session.update({ where: { id: session.id }, data: { status: "refunded" } }),
      db.outboxJob.create({
        data: {
          sessionId: session.id,
          jobType: "selldone_mark_refunded",
          payload: { orderId: session.selldoneOrder },
        },
      }),
    ]);
  }

  return res.status(200).json({ ok: true });
});
```

`src/routes/health.ts`:

```ts
import { Router } from "express";
export const health = Router();
health.get("/healthz", (_req, res) => res.json({ ok: true, ts: Date.now() }));
```

### Phase 9 — Server Entry

`src/server.ts`:

```ts
import express from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import pinoHttp from "pino-http";
import { config } from "./config.js";
import { logger } from "./lib/logger.js";
import { checkout } from "./routes/checkout.js";
import { webhooks } from "./routes/webhooks.js";
import { health } from "./routes/health.js";
import { startOutboxWorker } from "./services/outbox.js";

const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(pinoHttp({ logger }));
app.use(cors({ origin: false }));

app.use("/checkout", rateLimit({ windowMs: 60_000, max: 30 }), checkout);
app.use("/webhooks", rateLimit({ windowMs: 60_000, max: 600 }), webhooks);
app.use(health);

app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, env: config.NODE_ENV }, "paysvc listening");
  startOutboxWorker();
});
```

### Phase 10 — Tests

`tests/hmac.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { hmacSha256, timingSafeEqualHex } from "../src/lib/hmac.js";

describe("hmac", () => {
  it("computes and verifies", () => {
    const sig = hmacSha256("secret", "hello");
    expect(timingSafeEqualHex(sig, sig)).toBe(true);
    expect(timingSafeEqualHex(sig, "deadbeef")).toBe(false);
  });
});
```

`tests/webhook.test.ts` — load supertest, send a webhook with valid + tampered signature, assert 200 vs 400.

`tests/integration.test.ts` — full happy path against a mocked provider.

### Phase 11 — Server Bootstrap

`scripts/bootstrap-vps.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

apt update && apt upgrade -y
apt install -y curl git ufw fail2ban

ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp 80/tcp 443/tcp
ufw --force enable

curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs postgresql redis-server

apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy

useradd -m -s /bin/bash paysvc || true
sudo -u postgres psql -c "CREATE USER paysvc WITH PASSWORD '$(openssl rand -hex 16)';" || true
sudo -u postgres psql -c "CREATE DATABASE paysvc OWNER paysvc;" || true

npm i -g pm2
echo "Bootstrap done."
```

`Caddyfile.example`:

```
pay.your-domain.com {
    reverse_proxy localhost:3000
    encode gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "strict-origin-when-cross-origin"
    }
}
```

`ecosystem.config.js`:

```js
module.exports = {
  apps: [{
    name: "paysvc",
    script: "dist/server.js",
    instances: 1,
    exec_mode: "fork",
    env: { NODE_ENV: "production" },
    max_memory_restart: "512M",
  }],
};
```

### Phase 12 — SellDone Configuration

Inside SellDone admin → Shop → Settings → Payments → Add Gateway → Custom:

| Field | Value |
|---|---|
| Name | Card Checkout |
| Currency | shop currency |
| Start URL | `https://pay.<domain>/checkout/start` |
| Webhook URL | `https://pay.<domain>/webhooks/selldone` |
| Return URL | `https://pay.<domain>/checkout/return` |

Copy SellDone API key and webhook secret into `.env`.

### Phase 13 — Processor Configuration

Inside BitPay dashboard (or chosen processor):

1. Branding → upload merchant logo, set primary colour to brand hex.
2. Webhooks → `https://pay.<domain>/webhooks/provider`.
3. Custom copy / footer text → paste `DISCLOSURE_TEXT` value.
4. Enable 3-D Secure.
5. Payout settings → settlement asset `USDT-TRC20`, wallet address from merchant.
6. Enable Apple Pay / Google Pay (BitPay support both via hosted form).

### Phase 14 — Smoke Test

`scripts/smoke-test.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
BASE="https://pay.example.com"

# 1. Health
curl -fsS $BASE/healthz | jq

# 2. Simulated SellDone start request (compute HMAC server-side in your CI)
echo "Run manual cart->payment->return flow with test PAN 4242 4242 4242 4242."
```

Manual matrix:

- `4242 4242 4242 4242` → success
- `4000 0000 0000 0002` → decline
- `4000 0000 0000 9995` → insufficient funds
- `4000 0027 6000 3184` → 3-DS challenge
- Replay same provider webhook 5× → only first applies
- Stop SellDone API mock → outbox retries until restored
- Tamper one byte in webhook body → 400

### Phase 15 — Go-Live

1. Swap sandbox keys for live keys in `.env`.
2. `pm2 reload ecosystem.config.js --update-env`.
3. Run a $1 live transaction with a real card.
4. Verify settlement on-chain (block explorer) into merchant wallet.
5. Switch SellDone gateway to live mode.
6. Arm monitoring alerts (Better Stack / UptimeRobot pinging `/healthz` every 30 s).

---

## 3. Compliance Rules (Must Hold Throughout Build)

These rules are part of the build contract. Do not violate them, even if requested mid-build.

1. **Disclosure line is rendered on the processor-hosted payment page AND in the order receipt email.** Text comes from `DISCLOSURE_TEXT` env var. Minimum readable size, sufficient contrast (WCAG AA against background).
2. **MCC reported to the processor must accurately reflect digital-asset settlement.** Do not pick an unrelated MCC to disguise the transaction nature.
3. **Card statement descriptor** must contain the processor name or a clear indicator of digital-asset processing. Do not set descriptors that imply an unrelated business.
4. **Card data never traverses our server.** Always use processor-hosted forms. Do not accept PAN/CVV on our endpoints under any circumstances.
5. **Webhook signature verification is non-bypassable.** No "skip verification in dev" flags that can leak to production.
6. **Logs must redact** Authorization headers, API keys, and any field whose key matches `*api_key*|*secret*|*token*`.
7. **No card data, ever, in logs or database** — not even last4. Store only processor session IDs.

If any future instruction conflicts with rules 1–4, stop and request clarification.

---

## 4. Operating Notes

- Outbox worker decouples processor retries from SellDone availability. If SellDone API is down for an hour, paid orders catch up automatically.
- Idempotency is enforced by `selldoneOrder` unique constraint on `Session` and `(provider, eventId)` on `WebhookEvent`.
- Refunds: trigger via processor dashboard; processor sends `payment_refunded` webhook; outbox marks SellDone order refunded.
- Kill switch: set `PAYMENTS_ENABLED=false` in `.env`, reload PM2 → `/checkout/start` returns 503 so SellDone can fall back to another gateway.
- Reusability: every environment-specific value is in `.env`. Migrating to a new VPS = run `bootstrap-vps.sh` + `pg_dump`/`pg_restore` + update DNS + update URLs in SellDone admin and processor dashboard.

---

## 5. Definition of Done

- All Phase 14 test cases pass against sandbox.
- One live $1 transaction completes end-to-end with on-chain settlement verified.
- `pm2 logs` shows no errors for 24 h under sandbox traffic.
- Monitoring is armed and alerts have been test-fired.
- Runbook (Phase 15 + Section 4) handed to merchant.
- Source code committed; `.env` and secrets excluded from git.
- Client has acknowledged in writing the disclosure copy and its placement.
