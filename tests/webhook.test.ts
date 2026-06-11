import { describe, it, expect } from "vitest";
import request from "supertest";
import express from "express";
import { hmacSha256 } from "../src/lib/hmac.js";
import { rawBody } from "../src/middleware/rawBody.js";
import { verifyProvider } from "../src/middleware/verifyProvider.js";

const PROVIDER_WEBHOOK_SECRET = "b".repeat(32);

function makeApp() {
  const app = express();
  app.post("/webhooks/provider", rawBody, verifyProvider, (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

describe("provider webhook signature verification", () => {
  it("accepts a valid x-signature", async () => {
    const body = '{"event":{"name":"invoice_completed","code":1006},"data":{"id":"inv_abc"}}';
    const sig = hmacSha256(PROVIDER_WEBHOOK_SECRET, body);
    const res = await request(makeApp())
      .post("/webhooks/provider")
      .set("content-type", "application/json")
      .set("x-signature", sig)
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("rejects a tampered body with 400", async () => {
    const body = '{"event":{"name":"invoice_completed","code":1006},"data":{"id":"inv_abc"}}';
    const sig = hmacSha256(PROVIDER_WEBHOOK_SECRET, body);
    const tampered = body.replace("inv_abc", "inv_xyz");
    const res = await request(makeApp())
      .post("/webhooks/provider")
      .set("content-type", "application/json")
      .set("x-signature", sig)
      .send(tampered);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("bad_signature");
  });

  it("rejects a missing signature with 400", async () => {
    const res = await request(makeApp())
      .post("/webhooks/provider")
      .set("content-type", "application/json")
      .send('{"event":{"name":"invoice_completed"}}');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("missing_signature");
  });
});
