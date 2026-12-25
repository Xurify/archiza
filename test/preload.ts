import { mock } from "bun:test";
import { MemoryCacheStorage } from "./helpers/cache";
import type { TestD1 } from "./helpers/d1";

let activeDb: TestD1 | null = null;
const cacheStorage = new MemoryCacheStorage();

export function setTestDb(db: TestD1 | null): void {
  activeDb = db;
}

export function getTestCaches(): MemoryCacheStorage {
  return cacheStorage;
}

const envProxy = {
  get DB(): D1Database {
    if (!activeDb) {
      throw new Error("Test D1 database not initialized. Call setTestDb(db) in beforeEach.");
    }
    return activeDb;
  },
};

mock.module("cloudflare:workers", () => ({
  env: envProxy,
}));

Object.defineProperty(globalThis, "caches", {
  value: cacheStorage,
  configurable: true,
  writable: true,
});
