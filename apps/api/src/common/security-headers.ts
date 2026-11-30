import type { NextFunction, Request, Response } from 'express';

/**
 * Response headers that cost nothing on a JSON API and close off what a browser
 * would otherwise allow:
 *
 * - `X-Content-Type-Options: nosniff` — a response is read as the type it says,
 *   so an uploaded file served back can never be run as a script.
 * - `X-Frame-Options: DENY` — no page may frame the API, including `/docs`.
 * - `Referrer-Policy: no-referrer` — links followed from API responses (a
 *   receipt URL, the docs) do not carry the API's address or query.
 * - `Strict-Transport-Security`, in production only — browsers keep to HTTPS
 *   for a year. Not on localhost, where it would pin `http://localhost:3000` to
 *   an HTTPS that does not exist.
 *
 * No Content-Security-Policy: the API returns JSON, which a policy does not
 * protect, and the one HTML page it serves, `/docs`, runs Swagger UI's scripts.
 * The policies that matter are on the three websites, in `render.yaml`.
 */
export function securityHeaders(opts: { hsts: boolean }) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (opts.hsts) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  };
}
