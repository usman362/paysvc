import axios from "axios";
import type { PaymentProvider, ProviderEvent } from "./types.js";
import { config } from "../config.js";

/**
 * PayRam adapter.
 *
 * Spec sources:
 * - https://docs.payram.com/api-integration/payments-api/create-payment
 * - https://docs.payram.com/api-integration/payments-api
 *
 * Known facts (from docs):
 *   - createSession endpoint: POST {host}/api/v1/payment
 *   - Auth header: `API-Key: <key>`  (NOT Bearer)
 *   - Request body has only: customerEmail, customerID, amountInUSD
 *     (no return_url, no metadata, no cancel_url — those are configured
 *      per-project in the PayRam dashboard, not per session.)
 *   - Settlement asset for card-to-crypto onramp: USDC on Base only.
 *
 * Assumptions (NOT explicitly published — verify against a real captured
 * webhook before going live):
 *   - Webhook is delivered as POST with a JSON body.
 *   - Webhook authenticates via `API-Key` header equal to a shared secret
 *     (PayRam docs: "validate the API-Key header to ensure they're really from PayRam").
 *     No HMAC body signature is documented; this is shared-secret auth, which is
 *     strictly weaker than HMAC because it doesn't bind the auth to the body.
 *     If PayRam adds HMAC later, swap this to a body-signed verification.
 *   - Webhook body includes at minimum `reference_id` and `status`.
 *     Status values are guessed from the API style; mapping table below.
 *
 * Correlation strategy:
 *   - We pass our SellDone `order_id` as PayRam's `customerID`. The webhook
 *     gives us back `reference_id`, which we stored as Session.providerSession
 *     at create time, so we can look up the session on webhook receipt.
 */
export const payram: PaymentProvider = {
  name: "payram",

  async createSession({ orderId, amount, customerEmail }) {
    const { data } = await axios.post(
      `${config.PROVIDER_API_BASE}/api/v1/payment`,
      {
        customerEmail,
        customerID: orderId,
        amountInUSD: amount,
      },
      {
        headers: {
          "API-Key": config.PROVIDER_API_KEY,
          "Content-Type": "application/json",
        },
        timeout: 15_000,
      }
    );

    return {
      providerSessionId: String(data.reference_id),
      redirectUrl: String(data.url),
    };
  },

  verifyWebhook(headers, _rawBody) {
    // Header name normalization — Express lowercases header names.
    const presented = (headers["api-key"] ?? headers["API-Key"] ?? "") as string;
    if (!presented) return false;
    // Constant-time compare to avoid leaking via timing differences.
    const a = Buffer.from(presented);
    const b = Buffer.from(config.PROVIDER_WEBHOOK_SECRET);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
    return diff === 0;
  },

  parseEvent(rawBody): ProviderEvent {
    const b = JSON.parse(rawBody.toString("utf8"));

    const status = String(b.status ?? b.payment_status ?? "").toLowerCase();
    const map: Record<string, ProviderEvent["type"]> = {
      paid: "payment_succeeded",
      completed: "payment_succeeded",
      success: "payment_succeeded",
      succeeded: "payment_succeeded",
      confirmed: "payment_succeeded",
      failed: "payment_failed",
      cancelled: "payment_failed",
      canceled: "payment_failed",
      declined: "payment_failed",
      expired: "payment_expired",
      timeout: "payment_expired",
      refunded: "payment_refunded",
      reversed: "payment_refunded",
    };

    const referenceId = String(b.reference_id ?? b.id ?? "");

    return {
      eventId: String(b.event_id ?? b.id ?? `${referenceId}:${status}`),
      type: map[status] ?? "payment_failed",
      providerSessionId: referenceId,
      amountReceived: b.amount ?? b.amountReceived,
      assetReceived: b.currency ?? b.asset ?? "USDC",
    };
  },
};
