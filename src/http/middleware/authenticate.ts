import type { NextFunction, Request, RequestHandler, Response } from "express";
import { UnauthorizedError } from "../../lib/errors.js";
import type { AuthService, AuthUser } from "../../modules/auth/auth.service.js";
import "../types.js";

export function authenticate(auth: AuthService): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.get("authorization") ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
      throw new UnauthorizedError();
    }
    req.user = await auth.authenticate(token);
    next();
  };
}

/** Returns the authenticated user; only valid on routes behind `authenticate`. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) {
    throw new UnauthorizedError();
  }
  return req.user;
}
