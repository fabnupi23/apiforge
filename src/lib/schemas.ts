import { z } from "zod";

export const uuidSchema = z.uuid({ message: "must be a valid UUID" });

export const idParamsSchema = z.object({ id: uuidSchema });
