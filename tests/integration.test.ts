import { describe, it } from "vitest";

describe.skip("integration: full happy path", () => {
  it.todo("POST /checkout/start with valid SellDone HMAC returns provider redirect URL");
  it.todo("POST /webhooks/provider payment_succeeded marks session paid and enqueues SellDone outbox job");
  it.todo("Outbox worker drains the job and calls SellDone markOrderPaid");
  it.todo("Replaying the same provider webhook is idempotent (duplicate response, no double outbox)");
  it.todo("payment_refunded webhook marks session refunded and enqueues markOrderRefunded");
});
