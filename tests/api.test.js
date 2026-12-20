import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createTalentFlowServer } from '../src/server/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../src/public');
const seedPath = path.resolve(__dirname, '../src/data/seed.json');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'talentflow-test-'));
}

async function startServer(options = {}) {
  const { server } = createTalentFlowServer({
    publicDir,
    seedPath,
    enableRequestLogs: false,
    ...options,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function rawHttpGet(baseUrl, rawPath) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(baseUrl);
    const req = http.request(
      { hostname: parsed.hostname, port: parsed.port, path: rawPath, method: 'GET' },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('API lifecycle: health, CRUD, stage transitions, persistence across restart, reset', async () => {
  const tempDir = makeTempDir();
  const dataFilePath = path.join(tempDir, 'state.json');
  const app1 = await startServer({ dataFilePath, enableDemoReset: true });

  try {
    // 1. Health & Readiness & Security Headers
    const healthRes = await fetch(`${app1.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.match(healthRes.headers.get('content-security-policy') || '', /style-src 'self'/);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.synthetic, true);

    const readyRes = await fetch(`${app1.baseUrl}/api/ready`);
    assert.equal(readyRes.status, 200);

    // 2. Meta includes license inventory
    const metaRes = await fetch(`${app1.baseUrl}/api/meta`);
    const meta = await metaRes.json();
    assert.ok(meta.licenses.length >= 4);

    // 3. Create new open role
    const jobRes = await fetch(`${app1.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Security Verification Engineer',
        department: 'Engineering',
        hiringManager: 'Morgan Yu (Simulated)',
        location: 'Remote',
        workMode: 'Remote',
        employmentType: 'Full-time',
        salaryMin: 120000,
        salaryMax: 150000,
        targetHires: 1,
        skills: 'Security, Testing, Node.js',
        description: 'Run automated security verification and static analysis checks for demo releases.',
      }),
    });
    assert.equal(jobRes.status, 201);
    const { job: createdJob } = await jobRes.json();
    assert.match(createdJob.id, /^JOB-\d+$/);

    // 4. Submit synthetic application to new open role
    const applyRes = await fetch(`${app1.baseUrl}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: createdJob.id,
        fullName: 'Ariella Stone',
        email: 'ariella.stone@example.test',
        location: 'Remote (US)',
        yearsExperience: 6,
        skills: 'Security, Node.js',
        summary: 'Synthetic candidate created during automated API integration test.',
        syntheticAck: true,
      }),
    });
    assert.equal(applyRes.status, 201);
    const applyBody = await applyRes.json();
    assert.equal(applyBody.candidate.skillMatch.score, 67);

    // 5. Reject duplicate application for same role + email
    const dupRes = await fetch(`${app1.baseUrl}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: createdJob.id,
        fullName: 'Ariella Stone',
        email: 'ariella.stone@example.test',
        location: 'Remote (US)',
        yearsExperience: 6,
        skills: 'Security, Node.js',
        syntheticAck: true,
      }),
    });
    assert.equal(dupRes.status, 409);

    // 6. Reject application to paused role (JOB-106)
    const pausedRes = await fetch(`${app1.baseUrl}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: 'JOB-106',
        fullName: 'Paused Tester',
        email: 'paused@example.test',
        location: 'Toronto, CA',
        yearsExperience: 3,
        skills: 'Testing',
        syntheticAck: true,
      }),
    });
    assert.equal(pausedRes.status, 409);

    // 7. Status lookup requires matching receipt ID and email
    const badLookup = await fetch(`${app1.baseUrl}/api/applications/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiptId: applyBody.receiptId, email: 'wrong@example.test' }),
    });
    assert.equal(badLookup.status, 404);

    const goodLookup = await fetch(`${app1.baseUrl}/api/applications/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiptId: applyBody.receiptId, email: 'ariella.stone@example.test' }),
    });
    assert.equal(goodLookup.status, 200);
    const lookupJson = await goodLookup.json();
    assert.equal(lookupJson.application.stage, 'applied');

    // 8. Stage transition guards
    const invalidMove = await fetch(`${app1.baseUrl}/api/candidates/${applyBody.receiptId}/stage`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'hired' }),
    });
    assert.equal(invalidMove.status, 409);

    const validMove = await fetch(`${app1.baseUrl}/api/candidates/${applyBody.receiptId}/stage`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'screening', note: 'Passed automated check' }),
    });
    assert.equal(validMove.status, 200);

    // 9. Scorecard, note, and future interview scheduling
    const scoreRes = await fetch(`${app1.baseUrl}/api/candidates/${applyBody.receiptId}/scores`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ technical: 5, communication: 4, roleFit: 5 }),
    });
    assert.equal(scoreRes.status, 200);

    const noteRes = await fetch(`${app1.baseUrl}/api/candidates/${applyBody.receiptId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: 'Tester (Simulated)', content: 'Strong security fundamentals.' }),
    });
    assert.equal(noteRes.status, 201);

    const futureIso = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const intRes = await fetch(`${app1.baseUrl}/api/candidates/${applyBody.receiptId}/interviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scheduledFor: futureIso,
        durationMinutes: 45,
        interviewer: 'Morgan Yu (Simulated)',
        format: 'Video (Simulated)',
        note: 'Threat modeling discussion',
      }),
    });
    assert.equal(intRes.status, 201);

    // 10. CSV Export
    const csvRes = await fetch(`${app1.baseUrl}/api/export/candidates.csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') || '', /text\/csv/);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes(applyBody.receiptId));

    // 11. Reset requires X-Demo-Confirm: reset header
    const noConfirmReset = await fetch(`${app1.baseUrl}/api/admin/reset`, { method: 'POST' });
    assert.equal(noConfirmReset.status, 400);

    // Close and reopen server to verify atomic file persistence across restart
    await app1.close();
    const app2 = await startServer({ dataFilePath, enableDemoReset: true });
    try {
      const detailRes = await fetch(`${app2.baseUrl}/api/candidates/${applyBody.receiptId}`);
      assert.equal(detailRes.status, 200);
      const detail = await detailRes.json();
      assert.equal(detail.candidate.stage, 'screening');
      assert.equal(detail.interviews.length, 1);
      assert.ok(detail.notes.length >= 2);

      // Reset restores seed counts
      const resetRes = await fetch(`${app2.baseUrl}/api/admin/reset`, {
        method: 'POST',
        headers: { 'X-Demo-Confirm': 'reset' },
      });
      assert.equal(resetRes.status, 200);
      const afterReset = await fetch(`${app2.baseUrl}/api/candidates/${applyBody.receiptId}`);
      assert.equal(afterReset.status, 404);
    } finally {
      await app2.close();
    }
  } finally {
    if (app1.server.listening) await app1.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Security & boundary handling: traversal, dotfiles, malformed JSON, payload limit, reset disabled', async () => {
  const app = await startServer({ dataFilePath: null, enableDemoReset: false });
  try {
    // Path traversal blocked
    const traversal = await rawHttpGet(app.baseUrl, '/..%2f..%2fserver/app.js');
    assert.equal(traversal.status, 403);

    // Dotfile blocked
    const dotfile = await rawHttpGet(app.baseUrl, '/.env');
    assert.equal(dotfile.status, 403);

    // Missing static asset with extension returns 404 (not index.html)
    const missingAsset = await fetch(`${app.baseUrl}/missing-bundle.js`);
    assert.equal(missingAsset.status, 404);

    // Wrong method on static asset
    const badMethod = await fetch(`${app.baseUrl}/`, { method: 'DELETE' });
    assert.equal(badMethod.status, 405);

    // Wrong Content-Type rejected
    const wrongType = await fetch(`${app.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    assert.equal(wrongType.status, 415);

    // Malformed JSON rejected
    const badJson = await fetch(`${app.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    // Oversized JSON payload rejected
    const huge = await fetch(`${app.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x'.repeat(70_000) }),
    });
    assert.equal(huge.status, 413);

    // Reset disabled returns 403
    const disabledReset = await fetch(`${app.baseUrl}/api/admin/reset`, {
      method: 'POST',
      headers: { 'X-Demo-Confirm': 'reset' },
    });
    assert.equal(disabledReset.status, 403);

    // /data/seed.json served cleanly for static-fallback dev parity
    const seedRes = await fetch(`${app.baseUrl}/data/seed.json`);
    assert.equal(seedRes.status, 200);
    const seedJson = await seedRes.json();
    assert.equal(seedJson.meta.synthetic, true);

    // Internal server source and manifest blocked even when dist/ root is used
    const serverBlocked = await rawHttpGet(app.baseUrl, '/server/app.js');
    assert.equal(serverBlocked.status, 403);
    const manifestBlocked = await rawHttpGet(app.baseUrl, '/manifest.json');
    assert.equal(manifestBlocked.status, 403);
  } finally {
    await app.close();
  }
});
