# paysvc — SellDone Crypto Checkout

Card-to-crypto payment service for SellDone, **disclosed-settlement mode**.

Customers pay with Visa / Mastercard / Apple Pay / Google Pay on a processor-hosted form (BitPay primary, adapter-swappable). The merchant settles in crypto (USDT-TRC20 recommended). A regulatory disclosure line is rendered on the payment page and the receipt — it is mandatory and must not be removed or hidden.

See [CLAUDE.md](./CLAUDE.md) for the full build spec and compliance rules.

## Stack

- Node.js 20+, TypeScript, Express
- Prisma + Postgres 16
- Redis 7 (idempotency / rate-limit counters)
- PM2 + Caddy on Ubuntu 22.04

## Local setup

```bash
cp .env.example .env          # fill in real values
npm install
npx prisma generate
npx prisma migrate dev         # requires DATABASE_URL pointing at a live Postgres
npm run dev                    # starts on PORT (default 3000)
```

## Tests

```bash
npm test                       # vitest run
npm run typecheck              # tsc --noEmit
```

## Deploy

1. Provision Ubuntu 22.04 VPS.
2. Run `scripts/bootstrap-vps.sh` (installs Node 20, Postgres, Redis, Caddy, PM2, ufw).
3. Copy this repo, fill `.env`, `npm ci`, `npm run build`, `npm run migrate`.
4. `cp Caddyfile.example /etc/caddy/Caddyfile` (set domain), `systemctl reload caddy`.
5. `pm2 start ecosystem.config.js && pm2 save && pm2 startup`.
6. Configure SellDone Custom Gateway URLs and BitPay dashboard — see CLAUDE.md Phases 12–13.

## Kill switch

Set `PAYMENTS_ENABLED=false` in `.env` and `pm2 reload ecosystem.config.js --update-env` → `/checkout/start` returns 503 so SellDone falls back to another gateway.

## Compliance

Disclosure line (env: `DISCLOSURE_TEXT`) must appear on the processor-hosted payment page and in the order receipt email. MCC 6051 in the processor account. Statement descriptor must contain the processor name. Card data never traverses this server. Webhook signature verification is non-bypassable.

If any change request conflicts with the disclosure / MCC / descriptor rules, stop and escalate — see CLAUDE.md §3.
