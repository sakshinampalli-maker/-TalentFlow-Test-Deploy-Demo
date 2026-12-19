# Supplied & Licensed Asset Inventory

This demo strictly uses original, synthetic, or MIT/system-provided inputs. Zero external stock media, third-party icon packs, external web fonts, CDN scripts, or scraped datasets are included.

| Asset / Component | Location | Origin / Provenance | License / Terms | Verified by Automation |
|---|---|---|---|---|
| Application server & domain logic | `src/server/*.js` | Original authored code for this task | MIT (`LICENSE`) | Bundle manifest + SHA-256 |
| Frontend HTML, CSS, ES module UI | `src/public/*` | Original authored code for this task | MIT (`LICENSE`) | Zero `innerHTML`, zero inline styles, zero external URLs |
| Brand mark SVG & navigation icons | `src/public/favicon.svg`, inline paths in `src/public/index.html` | Original hand-authored geometric vector paths | MIT (`LICENSE`) | Verified zero external URLs |
| Candidate initials avatars | CSS classes `.avatar-tone-0..5` in `src/public/styles.css` | Original deterministic CSS styling (no photos) | MIT (`LICENSE`) | Bundle manifest |
| Synthetic recruitment dataset | `src/data/seed.json` | Original fictional dataset (`@example.test` per RFC 2606/6761) | CC0-1.0 / Synthetic | `meta.synthetic === true` & `@example.test` check |
| Build, verification & smoke scripts | `scripts/*.mjs` | Original authored scripts for this task | MIT (`LICENSE`) | Executed directly |
| Automated test suite | `tests/*.test.js` | Original authored tests using `node:test` | MIT (`LICENSE`) | Executed via `npm test` |
| Node.js runtime & standard library | Local runtime (`v26.2.0`; `>=20.0.0` target) | OpenJS Foundation | MIT | `package.json` (`0` npm dependencies) |
| Typography | `ui-sans-serif, system-ui, ...` | Operating system installed fonts | System-provided | Zero `@font-face` / CDN requests |
| Deployment blueprints | `Dockerfile`, `render.yaml`, `Procfile`, `.env.example` | Original authored configs | MIT (`LICENSE`) | Static review (container build untested locally) |

## Verification Rule

`npm run verify:bundle` and `tests/build.test.js` automatically enforce:
1. SHA-256 digest and byte-size match for every file in `dist/` against `dist/manifest.json`.
2. Zero `http://` or `https://` URLs inside `dist/public/*` (only `http://www.w3.org/2000/svg` namespace allowed).
3. Zero `.innerHTML =` assignments in client JavaScript.
4. Zero inline `style=` attributes or `<style>` tags in `dist/public/index.html`.
5. Every seed candidate email ends with `@example.test`.
6. Zero entries in `package.json` `dependencies`.
