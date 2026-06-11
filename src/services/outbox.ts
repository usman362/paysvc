import { db } from "../lib/db.js";
import { markOrderPaid, markOrderRefunded } from "./selldone.js";
import { logger } from "../lib/logger.js";

const backoff = (n: number) => Math.min(3600_000, 1000 * Math.pow(4, n));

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
      await db.outboxJob.update({
        where: { id: job.id },
        data: { completedAt: new Date() },
      });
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
  setInterval(() => {
    drainOutbox().catch(() => {});
  }, 5_000);
}
