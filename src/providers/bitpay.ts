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
        posData: JSON.stringify({ disclosure: disclosureText }),
      },
      {
        headers: {
          "X-Accept-Version": "2.0.0",
          Authorization: `Bearer ${config.PROVIDER_API_KEY}`,
        },
      }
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
