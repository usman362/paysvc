import type { PaymentProvider, ProviderEvent } from "./types.js";

export const paygate: PaymentProvider = {
  name: "paygate",

  async createSession(_input) {
    throw new Error("paygate adapter: createSession not implemented");
  },

  verifyWebhook(_headers, _rawBody) {
    throw new Error("paygate adapter: verifyWebhook not implemented");
  },

  parseEvent(_rawBody): ProviderEvent {
    throw new Error("paygate adapter: parseEvent not implemented");
  },
};
