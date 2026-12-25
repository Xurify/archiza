interface StoredEntry {
  body: string;
  headers: [string, string][];
  status: number;
  expiresAt: number;
}

export class MemoryCache {
  private readonly entries = new Map<string, StoredEntry>();
  public hits = 0;
  public misses = 0;

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) this.entries.delete(key);
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    return new Response(entry.body, { status: entry.status, headers: entry.headers });
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    const cacheControl = response.headers.get("cache-control") ?? "";
    const match = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSeconds = match ? Number(match[1]) : 60;
    const body = await response.clone().text();
    const headers: [string, string][] = [];
    response.headers.forEach((value, name) => {
      headers.push([name, value]);
    });
    this.entries.set(key, {
      body,
      headers,
      status: response.status,
      expiresAt: Date.now() + maxAgeSeconds * 1000,
    });
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }
}

export class MemoryCacheStorage {
  private readonly buckets = new Map<string, MemoryCache>();

  async open(cacheName: string): Promise<MemoryCache> {
    let bucket = this.buckets.get(cacheName);
    if (!bucket) {
      bucket = new MemoryCache();
      this.buckets.set(cacheName, bucket);
    }
    return bucket;
  }

  clearAll(): void {
    for (const bucket of this.buckets.values()) {
      bucket.clear();
    }
  }
}
