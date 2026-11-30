import { z } from 'zod';

/**
 * The `z` every schema in this package is built with, configured first.
 *
 * These schemas run in the console and the apps, whose sites forbid eval in
 * their Content Security Policy. Zod 4 compiles a fast path for each object
 * schema with `new Function` — and decides whether it may, by trying, when
 * the schema is *built*. Built at import, before any app code could configure
 * Zod, so the try is refused and reported as a policy violation on page load.
 * `jitless` set here, ahead of every schema in the package, skips the try and
 * the compiled path; forms of a dozen fields lose nothing.
 *
 * The API builds its own schemas in core and commerce, where eval is allowed,
 * and imports nothing but types from this package.
 */
z.config({ jitless: true });

export { z };
