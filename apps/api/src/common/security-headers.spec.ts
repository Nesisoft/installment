import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { securityHeaders } from './security-headers';

function run(hsts: boolean) {
  const headers = new Map<string, string>();
  const res = { setHeader: (k: string, v: string) => headers.set(k.toLowerCase(), v) };
  const next = vi.fn();
  securityHeaders({ hsts })({} as Request, res as unknown as Response, next as NextFunction);
  return { headers, next };
}

describe('securityHeaders', () => {
  it('sets the browser protections and passes the request on', () => {
    const { headers, next } = run(false);
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('referrer-policy')).toBe('no-referrer');
    expect(next).toHaveBeenCalledOnce();
  });

  it('pins HTTPS only when asked to, so localhost is never pinned', () => {
    expect(run(false).headers.has('strict-transport-security')).toBe(false);
    expect(run(true).headers.get('strict-transport-security')).toBe('max-age=31536000');
  });
});
