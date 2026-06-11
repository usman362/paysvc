import { Router } from "express";
import { rawBody } from "../middleware/rawBody.js";
import { provider } from "../providers/index.js";
import { db } from "../lib/db.js";
import { logger } from "../lib/logger.js";

export const webhooks = Router();

webhooks.post("/provider", rawBody, async (req, res) => {
  const raw = (req as any).rawBody as Buffer;
  const ok = provider.verifyWebhook(req.headers as Record<string, string>, raw);
  if (!ok) {
    logger.warn("provider webhook bad signature");
    return res.status(400).json({ error: "bad_signature" });
  }
  const evt = provider.parseEvent(raw);

  try {
    await db.webhookEvent.create({
      data: {
        provider: provider.name,
        eventId: evt.eventId,
        eventType: evt.type,
        signatureOk: true,
        body: JSON.parse(raw.toString("utf8")),
      },
    });
  } catch (err: any) {
    // Prisma error P2002 = unique constraint violation — the (provider, eventId)
    // pair has already been processed. Treat as a true duplicate (200, idempotent).
    // Any other error (DB connection, disk full, schema drift, …) MUST surface as 5xx
    // so the processor retries; otherwise we silently drop the event forever.
    if (err?.code === "P2002") {
      return res.status(200).json({ ok: true, duplicate: true });
    }
    throw err;
  }

  const session = await db.session.findFirst({
    where: { providerSession: evt.providerSessionId },
  });
  if (!session) return res.status(200).json({ ok: true, unknown: true });

  if (evt.type === "payment_succeeded") {
    await db.$transaction([
      db.session.update({
        where: { id: session.id },
        data: { status: "paid", paidAt: new Date() },
      }),
      db.outboxJob.create({
        data: {
          sessionId: session.id,
          jobType: "selldone_mark_paid",
          payload: {
            orderId: session.selldoneOrder,
            paymentRef: evt.providerSessionId,
            paidAt: new Date().toISOString(),
          },
        },
      }),
    ]);
  } else if (evt.type === "payment_failed" || evt.type === "payment_expired") {
    await db.session.update({
      where: { id: session.id },
      data: { status: evt.type === "payment_failed" ? "failed" : "expired" },
    });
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
