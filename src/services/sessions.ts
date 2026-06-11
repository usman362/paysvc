import { db } from "../lib/db.js";
import { provider } from "../providers/index.js";
import { config } from "../config.js";

export async function createCheckoutSession(input: {
  orderId: string;
  shopId: string;
  amount: number;
  currency: string;
  customerEmail: string;
  returnUrl: string;
  cancelUrl: string;
  rawPayload: unknown;
}) {
  const existing = await db.session.findUnique({ where: { selldoneOrder: input.orderId } });
  if (existing && existing.status === "pending" && existing.providerSession) {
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

  return db.session
    .upsert({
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
    })
    .then((row) => ({ ...row, redirectUrl: providerResp.redirectUrl }));
}
