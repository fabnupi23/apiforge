import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { Env } from "../../config/env.js";
import { parse } from "../../lib/validation.js";
import { currentUser } from "../../http/middleware/authenticate.js";
import { loginSchema, registerSchema } from "./auth.schemas.js";
import type { AuthService } from "./auth.service.js";

export function authRouter(
  auth: AuthService,
  requireAuth: RequestHandler,
  env: Pick<Env, "AUTH_RATE_LIMIT" | "AUTH_RATE_LIMIT_WINDOW_MS">,
): Router {
  const router = Router();
  // Throttles credential stuffing and mass registration per client IP.
  const limiter = rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json({
        error: { code: "rate_limited", message: "Too many attempts, please try again later" },
      });
    },
  });

  router.post("/register", limiter, async (req, res) => {
    const user = await auth.register(parse(registerSchema, req.body));
    res.status(201).json(user);
  });

  router.post("/login", limiter, async (req, res) => {
    const token = await auth.login(parse(loginSchema, req.body));
    res.set("Cache-Control", "no-store").json(token);
  });

  router.get("/me", requireAuth, async (req, res) => {
    res.json(await auth.profile(currentUser(req).id));
  });

  return router;
}
