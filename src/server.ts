import express from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import pinoHttp from "pino-http";
import { config } from "./config.js";
import { logger } from "./lib/logger.js";
import { checkout } from "./routes/checkout.js";
import { webhooks } from "./routes/webhooks.js";
import { health } from "./routes/health.js";
import { startOutboxWorker } from "./services/outbox.js";

const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(pinoHttp({ logger }));
app.use(cors({ origin: false }));

app.use("/checkout", rateLimit({ windowMs: 60_000, max: 30 }), checkout);
app.use("/webhooks", rateLimit({ windowMs: 60_000, max: 600 }), webhooks);
app.use(health);

app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, env: config.NODE_ENV }, "paysvc listening");
  startOutboxWorker();
});
