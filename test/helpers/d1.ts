import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface TestD1 extends D1Database {
  sqlite: Database;
  queryCount: number;
  resetQueryCount(): void;
  close(): void;
}

class SqlitePreparedStatement {
  private readonly sqlite: Database;
  private readonly sql: string;
  private readonly params: unknown[];
  private readonly onExecute: () => void;

  constructor(sqlite: Database, sql: string, params: unknown[], onExecute: () => void) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.params = params;
    this.onExecute = onExecute;
  }

  bind(...values: unknown[]): SqlitePreparedStatement {
    return new SqlitePreparedStatement(this.sqlite, this.sql, values, this.onExecute);
  }

  private createMeta(changes = 0): D1Meta & Record<string, unknown> {
    return {
      duration: 0,
      size_after: 0,
      rows_read: 0,
      rows_written: changes,
      last_row_id: 0,
      changed_db: changes > 0,
      changes,
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    this.onExecute();
    const trimmed = this.sql.trim().toUpperCase();
    const statement = this.sqlite.query(this.sql);
    if (trimmed.startsWith("SELECT") || trimmed.startsWith("WITH") || trimmed.startsWith("EXPLAIN") || trimmed.startsWith("PRAGMA")) {
      const results = statement.all(...this.params) as T[];
      return { results, success: true, meta: this.createMeta(0) };
    }
    const outcome = statement.run(...this.params);
    return { results: [] as T[], success: true, meta: this.createMeta(outcome.changes) };
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    this.onExecute();
    const row = this.sqlite.query(this.sql).get(...this.params) as Record<string, unknown> | null;
    if (!row) return null;
    if (column !== undefined) return (row[column] ?? null) as T | null;
    return row as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    this.onExecute();
    const outcome = this.sqlite.query(this.sql).run(...this.params);
    return { results: [] as T[], success: true, meta: this.createMeta(outcome.changes) };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const result = await this.all<Record<string, unknown>>();
    return result.results.map((row) => Object.values(row)) as T[];
  }
}

export function createTestDb(migrationsDir = join(process.cwd(), "migrations")): TestD1 {
  const sqlite = new Database(":memory:");
  const migrationFiles = readdirSync(migrationsDir)
    .filter((fileName) => fileName.endsWith(".sql"))
    .sort();

  for (const fileName of migrationFiles) {
    const sql = readFileSync(join(migrationsDir, fileName), "utf8");
    sqlite.exec(sql);
  }

  let queryCount = 0;
  const increment = (): void => {
    queryCount += 1;
  };

  const database: TestD1 = {
    sqlite,
    get queryCount(): number {
      return queryCount;
    },
    resetQueryCount(): void {
      queryCount = 0;
    },
    close(): void {
      sqlite.close();
    },
    prepare(query: string): D1PreparedStatement {
      return new SqlitePreparedStatement(sqlite, query, [], increment) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      for (const statement of statements) {
        results.push(await statement.all<T>());
      }
      return results;
    },
    async exec(query: string): Promise<D1ExecResult> {
      increment();
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      return new ArrayBuffer(0);
    },
    withSession(): D1DatabaseSession {
      throw new Error("withSession not implemented in TestD1");
    },
  };

  return database;
}

export interface SeedChannelInput {
  id: number;
  slug: string;
  name: string;
  en: string;
  tag: string;
  source: "archive" | "stvr" | "yt" | "lindat";
  localClock?: boolean;
  epochMs: number;
  startS: number;
  worldStartS?: number;
  items: Array<{
    durationS: number;
    source?: "archive" | "stvr" | "yt" | "lindat";
    ref: string;
    file?: string;
    title: string;
    year?: number | null;
    meta?: Record<string, unknown>;
  }>;
}

export function seedChannel(db: TestD1, input: SeedChannelInput): void {
  let startS = 0;
  let worldStartS = 0;

  for (const item of input.items) {
    startS += item.durationS;
    if (!item.meta?.geo) worldStartS += item.durationS;
  }

  const totalS = startS;
  const worldTotalS = worldStartS;

  db.sqlite
    .query(
      "INSERT INTO channels (id, slug, name, en, tag, source, local_clock, epoch_ms, start_s, total_s, world_start_s, world_total_s) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      input.id,
      input.slug,
      input.name,
      input.en,
      input.tag,
      input.source,
      input.localClock ? 1 : 0,
      input.epochMs,
      input.startS,
      totalS,
      input.worldStartS ?? 0,
      worldTotalS,
    );

  let currentStart = 0;
  let currentWorldStart = 0;
  const insertItem = db.sqlite.query(
    "INSERT INTO items (channel_id, pos, start_s, duration_s, source, ref, file, title, year, meta, world_start_s) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );

  input.items.forEach((item, position) => {
    const isGeolocked = Boolean(item.meta?.geo);
    insertItem.run(
      input.id,
      position,
      currentStart,
      item.durationS,
      item.source ?? input.source,
      item.ref,
      item.file ?? "",
      item.title,
      item.year ?? null,
      JSON.stringify(item.meta ?? {}),
      isGeolocked ? null : currentWorldStart,
    );
    currentStart += item.durationS;
    if (!isGeolocked) currentWorldStart += item.durationS;
  });
}
