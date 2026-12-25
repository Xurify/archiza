declare module "bun:test" {
  export function describe(label: string, callback: () => void): void;
  export function test(label: string, callback: () => void | Promise<void>): void;
  export function it(label: string, callback: () => void | Promise<void>): void;
  export function beforeEach(callback: () => void | Promise<void>): void;
  export function afterEach(callback: () => void | Promise<void>): void;
  export function beforeAll(callback: () => void | Promise<void>): void;
  export function afterAll(callback: () => void | Promise<void>): void;
  export function expect<T>(actual: T): {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toStrictEqual(expected: unknown): void;
    toBeCloseTo(expected: number, numDigits?: number): void;
    toBeGreaterThan(expected: number): void;
    toBeGreaterThanOrEqual(expected: number): void;
    toBeLessThan(expected: number): void;
    toBeLessThanOrEqual(expected: number): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toBeDefined(): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toContain(expected: unknown): void;
    toHaveLength(expected: number): void;
    toMatch(expected: string | RegExp): void;
    toThrow(expected?: string | RegExp): void;
    not: {
      toBe(expected: unknown): void;
      toEqual(expected: unknown): void;
      toContain(expected: unknown): void;
      toBeUndefined(): void;
      toBeNull(): void;
    };
  };
  export const mock: {
    <T extends (...args: never[]) => unknown>(implementation: T): T & {
      mock: { calls: Parameters<T>[] };
      mockClear(): void;
    };
    module(specifier: string, factory: () => Record<string, unknown>): Promise<void> | void;
  };
}

declare module "bun:sqlite" {
  export class Statement {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  }
  export class Database {
    constructor(filename?: string, options?: { readonly?: boolean; create?: boolean });
    exec(sql: string): void;
    query(sql: string): Statement;
    close(): void;
  }
}
