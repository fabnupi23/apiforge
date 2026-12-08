import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import type { Env } from "./config/env.js";
import { authenticate } from "./http/middleware/authenticate.js";
import { errorHandler, notFoundHandler } from "./http/middleware/error-handler.js";
import { requestLogging } from "./http/middleware/request-logging.js";
import { buildOpenApiDocument } from "./http/openapi.js";
import type { Logger } from "./lib/logger.js";
import type { PrismaClient } from "./lib/prisma.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { documentsRouter } from "./modules/documents/documents.routes.js";
import { DocumentService } from "./modules/documents/documents.service.js";
import { foldersRouter } from "./modules/folders/folders.routes.js";
import { FolderService } from "./modules/folders/folders.service.js";
import type { FileStorage } from "./storage/file-storage.js";
import { VERSION } from "./version.js";

export interface AppDependencies {
  env: Env;
  prisma: PrismaClient;
  storage: FileStorage;
  logger: Logger;
}

/** Application factory: all collaborators are injected, which keeps tests isolated. */
export function createApp({ env, prisma, storage, logger }: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);
  app.set("query parser", "simple");

  app.use(requestLogging(logger));
  app.use(helmet());
  if (env.CORS_ORIGINS.length > 0) {
    app.use(cors({ origin: env.CORS_ORIGINS, exposedHeaders: ["X-Request-ID", "Location"] }));
  }
  app.use(express.json({ limit: "100kb" }));

  const auth = new AuthService(prisma, env);
  const requireAuth = authenticate(auth);

  app.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok", database: "ok", version: VERSION });
    } catch (error) {
      logger.error({ err: error }, "health check failed");
      res.status(503).json({ status: "degraded", database: "unavailable", version: VERSION });
    }
  });

  const openApi = buildOpenApiDocument(VERSION);
  app.get("/openapi.json", (_req, res) => {
    res.json(openApi);
  });
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApi));

  const v1 = express.Router();
  v1.use("/auth", authRouter(auth, requireAuth, env));
  v1.use("/folders", requireAuth, foldersRouter(new FolderService(prisma)));
  v1.use(
    "/documents",
    requireAuth,
    documentsRouter(new DocumentService(prisma, storage, logger), env.MAX_UPLOAD_BYTES),
  );
  app.use("/api/v1", v1);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
