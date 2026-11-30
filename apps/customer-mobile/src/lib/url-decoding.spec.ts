import { describe, expect, it } from 'vitest';

// Just the Node API this needs: the app's tsconfig loads no Node types, on
// purpose, so React Native's own globals are the only ones in scope.
interface NodeRequire {
  (id: string): unknown;
  resolve(id: string): string;
}
const { process } = globalThis as unknown as {
  process: {
    cwd(): string;
    getBuiltinModule(id: 'node:module'): { createRequire(from: string): NodeRequire };
  };
};
const { createRequire } = process.getBuiltinModule('node:module');

/**
 * expo-router parses every URL's query string with query-string 7, which
 * decodes with decode-uri-component 0.2.2. That version's fallback for
 * malformed input was exponential (GHSA-vcc3-ghjq-m6fr) and quadratic
 * (GHSA-qr28-fpjm-wq7f): a link with a long run of broken `%XX` sequences
 * could freeze the shop tab. The fixed releases are ESM-only, which
 * query-string 7 cannot load, so the fix is backported by a pnpm patch
 * (patches/decode-uri-component@0.2.2.patch).
 *
 * Loaded the way expo-router loads it, so this fails if an upgrade ever
 * resolves a copy the patch does not reach.
 */
const fromExpoRouter = createRequire(
  createRequire(`${process.cwd()}/package.json`).resolve('expo-router/package.json'),
);
const queryString = fromExpoRouter('query-string') as {
  parse: (query: string) => Record<string, string | null | (string | null)[]>;
};

describe('query strings, as expo-router decodes them', () => {
  it('decodes ordinary values as before', () => {
    expect(queryString.parse('next=%2Forders&q=x+y&c=%E2%98%BA&r=%7B%ab%7Bc%7D')).toEqual({
      next: '/orders',
      q: 'x y',
      c: '☺',
      r: '{%ab{c}',
    });
  });

  it('keeps malformed bytes it cannot decode, and marks a lone %C2', () => {
    expect(queryString.parse('a=%C2%B5%E2%98&b=%FE%FF&c=%C2x')).toEqual({
      a: 'µ%E2%98',
      b: '��',
      c: '�x',
    });
  });

  it('gets through a long run of malformed encoding quickly', () => {
    // The unpatched decoder needs about half a second for 600 characters of
    // this; 60,000 would not finish.
    const hostile = 'q=' + '%C2'.repeat(20_000) + '%E0%A4%A'.repeat(2_000);
    const started = Date.now();
    const parsed = queryString.parse(hostile);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(String(parsed.q).startsWith('���')).toBe(true);
  });
});
