const baseUrl = (process.env.SMOKE_URL || 'http://127.0.0.1:4173').replace(/\/+$/, '');

async function assertFetch(path, expectedStatus = 200) {
  const res = await fetch(`${baseUrl}${path}`);
  if (res.status !== expectedStatus) {
    throw new Error(`Expected ${expectedStatus} from ${path}, got ${res.status}`);
  }
  return res;
}

const checks = [];

const home = await assertFetch('/');
const csp = home.headers.get('content-security-policy') || '';
if (!csp.includes("script-src 'self'")) {
  throw new Error('Missing strict Content-Security-Policy header on /');
}
const html = await home.text();
if (!html.includes('TalentFlow')) {
  throw new Error('Root HTML missing TalentFlow title');
}
checks.push('GET / (200 + strict CSP)');

const css = await assertFetch('/styles.css');
if (!(css.headers.get('content-type') || '').includes('text/css')) {
  throw new Error('styles.css returned wrong Content-Type');
}
checks.push('GET /styles.css (200)');

const js = await assertFetch('/app.js');
if (!(js.headers.get('content-type') || '').includes('javascript')) {
  throw new Error('app.js returned wrong Content-Type');
}
checks.push('GET /app.js (200)');

const localApi = await assertFetch('/local-api.js');
if (!(localApi.headers.get('content-type') || '').includes('javascript')) {
  throw new Error('local-api.js returned wrong Content-Type');
}
checks.push('GET /local-api.js (200)');

const seedRes = await assertFetch('/data/seed.json');
const seedJson = await seedRes.json();
if (!seedJson?.meta?.synthetic) {
  throw new Error('seed.json missing synthetic metadata');
}
checks.push('GET /data/seed.json (200 + synthetic)');

const blockedServer = await assertFetch('/server/app.js', 403);
await blockedServer.text();
checks.push('GET /server/app.js (403 blocked)');

const healthRes = await assertFetch('/api/health');
const health = await healthRes.json();
if (health.status !== 'ok' || health.synthetic !== true) {
  throw new Error(`Unexpected health response: ${JSON.stringify(health)}`);
}
checks.push(`GET /api/health (ok, ${health.store.counts.jobs} jobs, ${health.store.counts.candidates} candidates)`);

const readyRes = await assertFetch('/api/ready');
const ready = await readyRes.json();
if (ready.status !== 'ready') {
  throw new Error(`Service not ready: ${JSON.stringify(ready)}`);
}
checks.push('GET /api/ready (ready)');

const dashRes = await assertFetch('/api/dashboard');
const dash = await dashRes.json();
if (!Array.isArray(dash.funnel) || dash.funnel.length !== 6) {
  throw new Error('Dashboard funnel missing expected 6 stages');
}
checks.push(`GET /api/dashboard (funnel 6 stages, ${dash.totals.totalCandidates} total candidates)`);

const csvRes = await assertFetch('/api/export/candidates.csv');
const csv = await csvRes.text();
if (!csv.startsWith('Candidate ID,Full Name,')) {
  throw new Error('CSV export missing expected headers');
}
checks.push('GET /api/export/candidates.csv (200 + headers)');

const missing = await assertFetch('/api/does-not-exist', 404);
await missing.text();
checks.push('GET /api/does-not-exist (404)');

console.log(`PASS: Live smoke check against ${baseUrl}\n` + checks.map((c) => `  ✓ ${c}`).join('\n'));
