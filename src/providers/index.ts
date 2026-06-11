import { bitpay } from "./bitpay.js";
import { paygate } from "./paygate.js";
import { payram } from "./payram.js";
import { config } from "../config.js";
import type { PaymentProvider } from "./types.js";

const providers: Record<string, PaymentProvider> = { bitpay, paygate, payram };

export const provider: PaymentProvider = providers[config.PROVIDER]
  ?? (() => {
    throw new Error(`Unknown provider: ${config.PROVIDER}`);
  })();
