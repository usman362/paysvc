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
  customer: z.object({
    email: z.string().email(),
    name: z.string().optional(),
    country: z.string().optional(),
  }),
  items: z.array(z.any()),
  return_url: z.string().url(),
  cancel_url: z.string().url(),
});

export const checkout = Router();

checkout.post("/start", rawBody, verifySellDone, async (req, res) => {
  if (!config.PAYMENTS_ENABLED) return res.status(503).json({ error: "payments_disabled" });
  const parsed = StartSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_payload", details: parsed.error.flatten() });
  }
  const p = parsed.data;
  const session = await createCheckoutSession({
    orderId: p.order_id,
    shopId: p.shop_id,
    amount: p.amount,
    currency: p.currency,
    customerEmail: p.customer.email,
    returnUrl: p.return_url,
    cancelUrl: p.cancel_url,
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
