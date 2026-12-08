import { pino, type Logger } from "pino";

export type { Logger };

export function createLogger(level: string): Logger {
  return pino({
    level,
    base: { service: "apiforge" },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Defence in depth: credentials must never reach the logs.
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        'res.headers["set-cookie"]',
        "password",
        "*.password",
      ],
      censor: "[REDACTED]",
    },
  });
}
