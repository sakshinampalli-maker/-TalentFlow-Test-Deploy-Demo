import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

test('Production bundle manifest exists and SHA-256 digests match', () => {
  const manifestPath = path.join(distDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'Run npm run build before running tests');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.externalRuntimeDependencies, 0);
  assert.ok(manifest.artifacts.length >= 8);

  for (const artifact of manifest.artifacts) {
    const filePath = path.join(distDir, artifact.path);
    assert.ok(fs.existsSync(filePath), `Missing artifact ${artifact.path}`);
    const buf = fs.readFileSync(filePath);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    assert.equal(hash, artifact.sha256, `Digest mismatch for ${artifact.path}`);
  }
});

test('Public assets contain zero external URLs, zero innerHTML, and zero inline styles', () => {
  const pubDir = path.join(distDir, 'public');
  const urlRegex = /https?:\/\/[^\s"'<>)]+/gi;
  for (const name of fs.readdirSync(pubDir)) {
    const text = fs.readFileSync(path.join(pubDir, name), 'utf8');
    const urls = (text.match(urlRegex) || []).filter((u) => u !== 'http://www.w3.org/2000/svg');
    assert.deepEqual(urls, [], `Unexpected external URL in ${name}: ${urls.join(', ')}`);
    if (name.endsWith('.js')) {
      assert.equal(/\.innerHTML\s*=/.test(text), false, `innerHTML found in ${name}`);
    }
    if (name.endsWith('.html')) {
      assert.equal(/\sstyle\s*=/i.test(text), false, `inline style attribute found in ${name}`);
      assert.equal(/<style[\s>]/i.test(text), false, `inline <style> tag found in ${name}`);
    }
  }
});

test('Package has zero third-party runtime deps and seed uses only synthetic @example.test emails', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0);

  const seed = JSON.parse(fs.readFileSync(path.join(distDir, 'data', 'seed.json'), 'utf8'));
  assert.equal(seed.meta.synthetic, true);
  for (const cand of seed.candidates) {
    assert.ok(cand.email.endsWith('@example.test'), `Non-synthetic email: ${cand.email}`);
  }
});

test('Candidate Details drawer CSS & HTML prevent blank panel, enforce compact width, and support mobile', () => {
  const html = fs.readFileSync(path.join(distDir, 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(distDir, 'public', 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(distDir, 'public', 'app.js'), 'utf8');

  // Both drawer and backdrop must start hidden
  assert.match(html, /id="drawer-backdrop"[^>]*\bhidden\b/);
  assert.match(html, /id="candidate-drawer"[^>]*\bhidden\b/);

  // Explicit [hidden] rule prevents display:flex from painting a blank panel
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;/);

  // Desktop drawer width between 380px and 420px
  const widthMatch = css.match(/\.drawer\s*\{[^}]*?\bwidth:\s*(\d+)px;/s);
  assert.ok(widthMatch, 'Expected explicit desktop pixel width on .drawer');
  const widthPx = Number(widthMatch[1]);
  assert.ok(widthPx >= 380 && widthPx <= 420, `Expected drawer width 380-420px, got ${widthPx}px`);

  // Dark transparent backdrop, single-column drawer forms, mobile full width
  assert.match(css, /\.backdrop\s*\{[^}]*background:\s*rgba\(/s);
  assert.match(css, /\.drawer\s+\.form-grid\s*\{[^}]*grid-template-columns:\s*1fr;/s);
  assert.match(css, /@media\s*\(max-width:\s*640px\)\s*\{[^}]*\.drawer\s*\{[^}]*width:\s*100%;/s);

  // Close triggers wired and close clears stale drawer body + scroll lock
  assert.match(js, /btn-close-drawer'\)\.addEventListener\('click',\s*closeCandidateDrawer\)/);
  assert.match(js, /drawer-backdrop'\)\.addEventListener\('click',\s*closeCandidateDrawer\)/);
  assert.match(js, /e\.key === 'Escape'/);
  assert.match(js, /clearNode\(document\.getElementById\('drawer-body'\)\)/);
  assert.match(js, /classList\.remove\('drawer-open'\)/);
});
