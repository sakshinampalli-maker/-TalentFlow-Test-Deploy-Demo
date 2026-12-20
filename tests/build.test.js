import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const frontendDir = () =>
  fs.existsSync(path.join(distDir, 'public', 'index.html')) ? path.join(distDir, 'public') : distDir;

test('Production bundle manifest exists and SHA-256 digests match', () => {
  const manifestPath = path.join(distDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'Run npm run build before running tests');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.externalRuntimeDependencies, 0);
  assert.ok(manifest.artifacts.length >= 10);

  for (const artifact of manifest.artifacts) {
    const filePath = path.join(distDir, artifact.path);
    assert.ok(fs.existsSync(filePath), `Missing artifact ${artifact.path}`);
    const buf = fs.readFileSync(filePath);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    assert.equal(hash, artifact.sha256, `Digest mismatch for ${artifact.path}`);
  }
});

test('Frontend assets use relative paths, zero external URLs, zero innerHTML, and zero inline styles', () => {
  const pubDir = frontendDir();
  const urlRegex = /https?:\/\/[^\s"'<>)]+/gi;
  for (const entry of fs.readdirSync(pubDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (name === 'manifest.json' || name.startsWith('.')) continue;
    const text = fs.readFileSync(path.join(pubDir, name), 'utf8');
    const urls = (text.match(urlRegex) || []).filter((u) => u !== 'http://www.w3.org/2000/svg');
    assert.deepEqual(urls, [], `Unexpected external URL in ${name}: ${urls.join(', ')}`);
    if (name.endsWith('.js')) {
      assert.equal(/\.innerHTML\s*=/.test(text), false, `innerHTML found in ${name}`);
    }
    if (name.endsWith('.html')) {
      assert.equal(/\sstyle\s*=/i.test(text), false, `inline style attribute found in ${name}`);
      assert.equal(/<style[\s>]/i.test(text), false, `inline <style> tag found in ${name}`);
      assert.equal(/(?:href|src)="\/(?!\/)/.test(text), false, `root-relative asset path found in ${name}`);
      assert.match(text, /href="\.\/favicon\.svg"/);
      assert.match(text, /href="\.\/styles\.css"/);
      assert.match(text, /src="\.\/app\.js"/);
    }
  }
  assert.ok(fs.existsSync(path.join(distDir, '.nojekyll')), 'Expected .nojekyll for GitHub Pages');
  assert.ok(fs.existsSync(path.join(distDir, 'local-api.js')), 'Expected local-api.js in dist/');
  assert.ok(fs.existsSync(path.join(distDir, 'data', 'seed.json')), 'Expected data/seed.json in dist/');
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
  const pubDir = frontendDir();
  const html = fs.readFileSync(path.join(pubDir, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(pubDir, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(pubDir, 'app.js'), 'utf8');

  assert.match(html, /id="drawer-backdrop"[^>]*\bhidden\b/);
  assert.match(html, /id="candidate-drawer"[^>]*\bhidden\b/);
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;/);

  const widthMatch = css.match(/\.drawer\s*\{[^}]*?\bwidth:\s*(\d+)px;/s);
  assert.ok(widthMatch, 'Expected explicit desktop pixel width on .drawer');
  const widthPx = Number(widthMatch[1]);
  assert.ok(widthPx >= 380 && widthPx <= 420, `Expected drawer width 380-420px, got ${widthPx}px`);

  assert.match(css, /\.backdrop\s*\{[^}]*background:\s*rgba\(/s);
  assert.match(css, /\.drawer\s+\.form-grid\s*\{[^}]*grid-template-columns:\s*1fr;/s);
  assert.match(css, /@media\s*\(max-width:\s*640px\)\s*\{[^}]*\.drawer\s*\{[^}]*width:\s*100%;/s);

  assert.match(js, /btn-close-drawer'\)\.addEventListener\('click',\s*closeCandidateDrawer\)/);
  assert.match(js, /drawer-backdrop'\)\.addEventListener\('click',\s*closeCandidateDrawer\)/);
  assert.match(js, /e\.key === 'Escape'/);
  assert.match(js, /clearNode\(document\.getElementById\('drawer-body'\)\)/);
  assert.match(js, /classList\.remove\('drawer-open'\)/);
});

test('Static localStorage fallback adapter supports all views, persistence, corruption recovery, CSV, and reset', async () => {
  const localApiPath = pathToFileURL(path.join(distDir, 'local-api.js')).href;
  const { createLocalApiAdapter } = await import(localApiPath);
  const seedRaw = fs.readFileSync(path.join(distDir, 'data', 'seed.json'), 'utf8');

  const backing = new Map();
  const mockStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
  };
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => JSON.parse(seedRaw),
  });

  // Seed corrupt value first to verify automatic recovery
  mockStorage.setItem('talentflow_recruitment_portal_demo_state_v1', '{broken-json');

  const adapter = createLocalApiAdapter({
    seedUrl: './data/seed.json',
    storage: mockStorage,
    fetchFn: mockFetch,
    now: () => new Date('2026-12-20T12:00:00.000Z'),
  });

  const health = await adapter.request('/api/health');
  assert.equal(health.status, 'ok');
  assert.equal(health.staticFallback, true);
  assert.equal(health.store.mode, 'browser-localStorage');
  assert.equal(health.store.counts.jobs, 6);
  assert.equal(health.store.counts.candidates, 12);

  const ready = await adapter.request('/api/ready');
  assert.equal(ready.status, 'ready');

  const meta = await adapter.request('/api/meta');
  assert.ok(meta.licenses.length >= 5);

  const dashboard = await adapter.request('/api/dashboard');
  assert.equal(dashboard.funnel.length, 6);
  assert.equal(dashboard.totals.totalCandidates, 12);

  // Create role and submit synthetic application
  const { job } = await adapter.request('/api/jobs', {
    method: 'POST',
    body: {
      title: 'Static Pages Verifier',
      department: 'Engineering',
      hiringManager: 'Taylor Reed (Simulated)',
      location: 'Remote',
      workMode: 'Remote',
      employmentType: 'Full-time',
      salaryMin: 100000,
      salaryMax: 130000,
      targetHires: 1,
      skills: 'JavaScript, Testing, Accessibility',
      description: 'Verify static GitHub Pages fallback behavior across all recruitment views.',
    },
  });
  assert.match(job.id, /^JOB-\d+$/);

  const applied = await adapter.request('/api/applications', {
    method: 'POST',
    body: {
      jobId: job.id,
      fullName: '=Formula Candidate',
      email: 'static.user@example.test',
      location: 'Remote',
      yearsExperience: 5,
      skills: 'JavaScript, Testing',
      syntheticAck: true,
    },
  });
  assert.equal(applied.candidate.skillMatch.score, 67);

  // Duplicate and paused-role guards
  await assert.rejects(
    () =>
      adapter.request('/api/applications', {
        method: 'POST',
        body: {
          jobId: job.id,
          fullName: 'Duplicate',
          email: 'static.user@example.test',
          location: 'Remote',
          yearsExperience: 5,
          skills: 'JavaScript',
          syntheticAck: true,
        },
      }),
    (err) => err.status === 409
  );
  await assert.rejects(
    () =>
      adapter.request('/api/applications', {
        method: 'POST',
        body: {
          jobId: 'JOB-106',
          fullName: 'Paused Role',
          email: 'paused.static@example.test',
          location: 'Remote',
          yearsExperience: 3,
          skills: 'Testing',
          syntheticAck: true,
        },
      }),
    (err) => err.status === 409
  );

  // Privacy-scoped status lookup
  const lookup = await adapter.request('/api/applications/lookup', {
    method: 'POST',
    body: { receiptId: applied.receiptId, email: 'static.user@example.test' },
  });
  assert.equal(lookup.application.stage, 'applied');

  // Stage transition validation + scorecard + note + interview
  await assert.rejects(
    () => adapter.request(`/api/candidates/${applied.receiptId}/stage`, { method: 'PATCH', body: { stage: 'hired' } }),
    (err) => err.status === 409
  );
  await adapter.request(`/api/candidates/${applied.receiptId}/stage`, {
    method: 'PATCH',
    body: { stage: 'screening', note: 'Static smoke pass' },
  });
  await adapter.request(`/api/candidates/${applied.receiptId}/scores`, {
    method: 'PUT',
    body: { technical: 5, communication: 4, roleFit: 5 },
  });
  await adapter.request(`/api/candidates/${applied.receiptId}/notes`, {
    method: 'POST',
    body: { author: 'Tester (Simulated)', content: 'Persisted in browser localStorage.' },
  });
  await adapter.request(`/api/candidates/${applied.receiptId}/interviews`, {
    method: 'POST',
    body: {
      scheduledFor: '2026-12-25T15:00:00.000Z',
      durationMinutes: 45,
      interviewer: 'Taylor Reed (Simulated)',
      format: 'Video (Simulated)',
    },
  });

  // CSV formula neutralization
  const csv = await adapter.exportCandidatesCsv();
  assert.match(csv, /APP-1013,'=Formula Candidate,/);

  // Re-instantiate adapter to prove localStorage persistence across reload
  const adapter2 = createLocalApiAdapter({
    seedUrl: './data/seed.json',
    storage: mockStorage,
    fetchFn: mockFetch,
    now: () => new Date('2026-12-20T12:00:00.000Z'),
  });
  const detail = await adapter2.request(`/api/candidates/${applied.receiptId}`);
  assert.equal(detail.candidate.stage, 'screening');
  assert.equal(detail.interviews.length, 1);
  assert.ok(detail.notes.length >= 2);

  // Reset requires confirmation header and restores baseline
  await assert.rejects(() => adapter2.request('/api/admin/reset', { method: 'POST' }), (err) => err.status === 400);
  await adapter2.request('/api/admin/reset', { method: 'POST', headers: { 'X-Demo-Confirm': 'reset' } });
  const afterReset = await adapter2.request('/api/health');
  assert.equal(afterReset.store.counts.jobs, 6);
  assert.equal(afterReset.store.counts.candidates, 12);
});
