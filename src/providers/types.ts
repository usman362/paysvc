export type ProviderEvent = {
  eventId: string;
  type: "payment_succeeded" | "payment_failed" | "payment_expired" | "payment_refunded";
  providerSessionId: string;
  amountReceived?: number;
  assetReceived?: string;
};

export interface PaymentProvider {
  name: string;
  createSession(input: {
    orderId: string;
    amount: number;
    currency: string;
    customerEmail: string;
    returnUrl: string;
    cancelUrl: string;
    disclosureText: string;
  }): Promise<{ providerSessionId: string; redirectUrl: string }>;
  verifyWebhook(headers: Record<string, string>, rawBody: Buffer): boolean;
  parseEvent(rawBody: Buffer): ProviderEvent;
}
