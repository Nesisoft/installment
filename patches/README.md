# Patched dependencies

Applied by pnpm from `pnpm.patchedDependencies` in the root `package.json`. pnpm refuses to install
if a patch no longer applies, so a dependency update that changes a patched version stops here
rather than dropping the fix silently.

## `decode-uri-component@0.2.2`

**Why:** expo-router parses every URL's query string with `query-string` 7, which uses
`decode-uri-component` 0.2.2. That version's fallback decoder for malformed input is exponential
([GHSA-vcc3-ghjq-m6fr](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr)) and quadratic
([GHSA-qr28-fpjm-wq7f](https://github.com/advisories/GHSA-qr28-fpjm-wq7f)) in crafted runs of `%XX`,
so a link could freeze the shop or seller app. The fixed releases (0.5.1+) are ESM-only, and
`query-string` 7 loads the package with `require()`, so overriding the version would hand it a module
object instead of a function.

**What:** the fallback decoder from 0.5.1, rewritten in this version's CommonJS/ES5 style. The
exported function is otherwise unchanged: the type check, `+` to space, and the built-in decoder
tried first. Checked against 0.5.1 on 200,000 random inputs (identical output) and against 0.2.2 on
its documented examples (identical output).

**Audit:** both advisories are listed in `pnpm.auditConfig.ignoreGhsas`, because `pnpm audit` reads
the version, not the patch.

**Test:** `apps/customer-mobile/src/lib/url-decoding.spec.ts` loads `query-string` the way
expo-router does and checks a hostile query string is parsed in well under a second.

**Remove when:** expo-router depends on a `query-string` that brings `decode-uri-component` 0.5.1 or
later. Then delete the patch, its `patchedDependencies` entry and both `ignoreGhsas` entries.
