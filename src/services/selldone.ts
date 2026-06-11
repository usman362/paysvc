import axios from "axios";
import { config } from "../config.js";

export async function markOrderPaid(orderId: string, paymentRef: string, paidAt: Date) {
  await axios.patch(
    `${config.SELLDONE_API_BASE}/shops/${config.SELLDONE_SHOP_ID}/orders/${orderId}`,
    {
      status: "paid",
      payment_reference: paymentRef,
      paid_at: paidAt.toISOString(),
      gateway: "card-checkout",
    },
    { headers: { Authorization: `Bearer ${config.SELLDONE_API_KEY}` }, timeout: 10_000 }
  );
}

export async function markOrderRefunded(orderId: string) {
  await axios.patch(
    `${config.SELLDONE_API_BASE}/shops/${config.SELLDONE_SHOP_ID}/orders/${orderId}`,
    { status: "refunded" },
    { headers: { Authorization: `Bearer ${config.SELLDONE_API_KEY}` }, timeout: 10_000 }
  );
}
