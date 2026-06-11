import { describe, it, expect } from "vitest";
import { payram } from "../src/providers/payram.js";

// PROVIDER_WEBHOOK_SECRET is set by tests/setup.ts to "b".repeat(32).
const SECRET = "b".repeat(32);

describe("payram.verifyWebhook", () => {
  it("accepts a request with a matching API-Key header (lowercase, Express-style)", () => {
    const ok = payram.verifyWebhook({ "api-key": SECRET }, Buffer.from("{}"));
    expect(ok).toBe(true);
  });

  it("rejects a request with no API-Key header", () => {
    const ok = payram.verifyWebhook({}, Buffer.from("{}"));
    expect(ok).toBe(false);
  });

  it("rejects a request with a mismatched API-Key header", () => {
    const ok = payram.verifyWebhook({ "api-key": "wrong" }, Buffer.from("{}"));
    expect(ok).toBe(false);
  });

  it("rejects an empty API-Key header", () => {
    const ok = payram.verifyWebhook({ "api-key": "" }, Buffer.from("{}"));
    expect(ok).toBe(false);
  });
});

describe("payram.parseEvent — status mapping", () => {
  const cases: Array<[string, "payment_succeeded" | "payment_failed" | "payment_expired" | "payment_refunded"]> = [
    ["paid", "payment_succeeded"],
    ["completed", "payment_succeeded"],
    ["success", "payment_succeeded"],
    ["succeeded", "payment_succeeded"],
    ["confirmed", "payment_succeeded"],
    ["failed", "payment_failed"],
    ["cancelled", "payment_failed"],
    ["canceled", "payment_failed"],
    ["declined", "payment_failed"],
    ["expired", "payment_expired"],
    ["timeout", "payment_expired"],
    ["refunded", "payment_refunded"],
    ["reversed", "payment_refunded"],
  ];

  for (const [status, expected] of cases) {
    it(`maps status "${status}" to ${expected}`, () => {
      const body = JSON.stringify({ reference_id: "ref_abc", status });
      const evt = payram.parseEvent(Buffer.from(body));
      expect(evt.type).toBe(expected);
      expect(evt.providerSessionId).toBe("ref_abc");
    });
  }

  it("defaults to payment_failed for an unknown status", () => {
    const body = JSON.stringify({ reference_id: "ref_xyz", status: "something_weird" });
    const evt = payram.parseEvent(Buffer.from(body));
    expect(evt.type).toBe("payment_failed");
  });

  it("falls back to USDC if asset is not specified", () => {
    const body = JSON.stringify({ reference_id: "ref_1", status: "paid" });
    const evt = payram.parseEvent(Buffer.from(body));
    expect(evt.assetReceived).toBe("USDC");
  });

  it("synthesises an eventId from reference_id + status when not provided", () => {
    const body = JSON.stringify({ reference_id: "ref_2", status: "paid" });
    const evt = payram.parseEvent(Buffer.from(body));
    expect(evt.eventId).toBe("ref_2:paid");
  });

  it("respects an explicit event_id when present", () => {
    const body = JSON.stringify({ reference_id: "ref_3", status: "paid", event_id: "evt_custom" });
    const evt = payram.parseEvent(Buffer.from(body));
    expect(evt.eventId).toBe("evt_custom");
  });
});
