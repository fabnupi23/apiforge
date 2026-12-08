import type { Readable } from "node:stream";

/** Abstraction over blob storage so the local disk can be swapped for S3-compatible storage. */
export interface FileStorage {
  save(key: string, content: Buffer): Promise<void>;
  read(key: string): Readable;
  delete(key: string): Promise<void>;
}
