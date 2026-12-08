import { hash, verify } from "@node-rs/argon2";
import jwt from "jsonwebtoken";
import type { Env } from "../../config/env.js";
import { ConflictError, UnauthorizedError } from "../../lib/errors.js";
import { type PrismaClient, isUniqueViolation } from "../../lib/prisma.js";
import type { LoginInput, RegisterInput } from "./auth.schemas.js";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface PublicUser extends AuthUser {
  createdAt: Date;
}

export interface AccessToken {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

const ISSUER = "apiforge";
const AUDIENCE = "apiforge-api";
const ALGORITHM = "HS256";
export const INVALID_CREDENTIALS = "Invalid email or password";

export class AuthService {
  // Verified against when the email is unknown so response time does not reveal registered emails.
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Pick<Env, "JWT_SECRET" | "JWT_TTL_SECONDS">,
  ) {}

  async register(input: RegisterInput): Promise<PublicUser> {
    const passwordHash = await hash(input.password);
    try {
      return await this.prisma.user.create({
        data: { email: input.email, name: input.name, passwordHash },
        select: { id: true, email: true, name: true, createdAt: true },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError("An account with this email already exists");
      }
      throw error;
    }
  }

  async login(input: LoginInput): Promise<AccessToken> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user) {
      this.dummyHash ??= hash("timing-equalisation-placeholder");
      await verify(await this.dummyHash, input.password);
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }
    if (!(await verify(user.passwordHash, input.password))) {
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }
    const accessToken = jwt.sign({}, this.env.JWT_SECRET, {
      algorithm: ALGORITHM,
      subject: user.id,
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: this.env.JWT_TTL_SECONDS,
    });
    return { accessToken, tokenType: "Bearer", expiresIn: this.env.JWT_TTL_SECONDS };
  }

  /** Verifies a bearer token and loads the user, so deleted accounts lose access immediately. */
  async authenticate(token: string): Promise<AuthUser> {
    let subject: string | undefined;
    try {
      const payload = jwt.verify(token, this.env.JWT_SECRET, {
        algorithms: [ALGORITHM],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      subject = typeof payload === "string" ? undefined : payload.sub;
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        throw new UnauthorizedError("Token has expired");
      }
      throw new UnauthorizedError("Invalid token");
    }
    if (!subject || !/^[0-9a-f-]{36}$/i.test(subject)) {
      throw new UnauthorizedError("Invalid token");
    }
    const user = await this.prisma.user.findUnique({
      where: { id: subject },
      select: { id: true, email: true, name: true },
    });
    if (!user) {
      throw new UnauthorizedError("Invalid token");
    }
    return user;
  }

  async profile(userId: string): Promise<PublicUser> {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, name: true, createdAt: true },
    });
  }
}
