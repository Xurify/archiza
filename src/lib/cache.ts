interface MemoryEntry<T> {
  value: T;
  expiresAt: number;
}

export type WaitUntil = (promise: Promise<unknown>) => void;

const MAX_MEMORY_ENTRIES = 256;
const jsonCache = new Map<string, MemoryEntry<string>>();
const valueCache = new Map<string, MemoryEntry<unknown>>();

function setBounded<T>(store: Map<string, MemoryEntry<T>>, key: string, value: T, ttlSeconds: number): void {
  const now = Date.now();
  if (store.size >= MAX_MEMORY_ENTRIES) {
    for (const [entryKey, entry] of store) {
      if (entry.expiresAt <= now) store.delete(entryKey);
    }
    if (store.size >= MAX_MEMORY_ENTRIES) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
  }
  store.set(key, { value, expiresAt: now + ttlSeconds * 1000 });
}

export function getMemoryJson(key: string): string | undefined {
  const entry = jsonCache.get(key);
  if (entry && entry.expiresAt > Date.now()) return entry.value;
  return undefined;
}

export function setMemoryJson(key: string, value: string, ttlSeconds: number): void {
  setBounded(jsonCache, key, value, ttlSeconds);
}

export function getMemoryValue<T>(key: string): T | undefined {
  const entry = valueCache.get(key);
  if (entry && entry.expiresAt > Date.now()) return entry.value as T;
  return undefined;
}

export function setMemoryValue<T>(key: string, value: T, ttlSeconds: number): void {
  setBounded(valueCache, key, value, ttlSeconds);
}

export function clearMemoryCache(prefix?: string): void {
  if (!prefix) {
    jsonCache.clear();
    valueCache.clear();
    return;
  }
  for (const key of jsonCache.keys()) {
    if (key.startsWith(prefix)) jsonCache.delete(key);
  }
  for (const key of valueCache.keys()) {
    if (key.startsWith(prefix)) valueCache.delete(key);
  }
}

export function extractWaitUntil(locals: unknown): WaitUntil | undefined {
  const cfContext = (locals as { cfContext?: { waitUntil?: WaitUntil } } | undefined)?.cfContext;
  if (cfContext && typeof cfContext.waitUntil === "function") {
    return cfContext.waitUntil.bind(cfContext);
  }
  return undefined;
}

export async function cachedJson(
  key: string,
  seconds: number,
  compute: () => Promise<unknown>,
  waitUntil?: WaitUntil,
): Promise<string> {
  const memoryHit = getMemoryJson(key);
  if (memoryHit !== undefined) return memoryHit;

  const request = new Request(`https://cache.archiza/${key}`);
  const cache = await caches.open("archiza");
  const edgeHit = await cache.match(request);
  if (edgeHit) {
    const body = await edgeHit.text();
    setBounded(jsonCache, key, body, seconds);
    return body;
  }

  const computed = await compute();
  const body = JSON.stringify(computed);
  setBounded(jsonCache, key, body, seconds);
  setBounded(valueCache, key, computed, seconds);

  const putPromise = cache.put(request, new Response(body, { headers: { "cache-control": `max-age=${seconds}` } }));
  if (waitUntil) waitUntil(putPromise);
  else await putPromise;

  return body;
}

export async function cachedValue<T>(
  key: string,
  seconds: number,
  compute: () => Promise<T>,
  waitUntil?: WaitUntil,
): Promise<T> {
  const memoryHit = getMemoryValue<T>(key);
  if (memoryHit !== undefined) return memoryHit;

  const body = await cachedJson(key, seconds, compute, waitUntil);
  const refreshed = getMemoryValue<T>(key);
  if (refreshed !== undefined) return refreshed;

  const parsed = JSON.parse(body) as T;
  setBounded(valueCache, key, parsed, seconds);
  return parsed;
}

export function withNow(key: string, json: string, startedMs?: number): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "private, no-cache",
  };
  if (startedMs !== undefined) {
    headers["server-timing"] = `worker;dur=${(performance.now() - startedMs).toFixed(2)}`;
  }
  return new Response(`{"now":${Date.now()},"${key}":${json}}`, { headers });
}
