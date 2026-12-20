import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ALLOWED_TRANSITIONS,
  ConflictError,
  DEPARTMENTS,
  EMPLOYMENT_TYPES,
  INTERVIEW_FORMATS,
  JOB_STATUSES,
  NotFoundError,
  STAGES,
  STAGE_LABELS,
  ValidationError,
  WORK_MODES,
  cleanString,
  computeDashboardMetrics,
  computeSkillMatch,
  serializeCandidatesCsv,
  validateApplicationPayload,
  validateInterviewPayload,
  validateJobPayload,
  validateNotePayload,
  validateScorecardPayload,
  validateStageTransition,
} from './domain.js';
import { DemoStore } from './store.js';

const MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function applySecurityHeaders(res) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, value);
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, body, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      const err = new Error('Content-Type must be application/json.');
      err.status = 415;
      err.code = 'UNSUPPORTED_MEDIA_TYPE';
      req.resume();
      reject(err);
      return;
    }

    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      const err = new Error(`Request payload exceeds ${MAX_BODY_BYTES} byte limit.`);
      err.status = 413;
      err.code = 'PAYLOAD_TOO_LARGE';
      req.resume();
      reject(err);
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error(`Request payload exceeds ${MAX_BODY_BYTES} byte limit.`);
        err.status = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        // Let the response flush cleanly instead of resetting the TCP socket mid-reply.
        req.resume();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new ValidationError('JSON body must be an object.');
        }
        resolve(parsed);
      } catch (err) {
        if (err instanceof ValidationError) {
          reject(err);
          return;
        }
        const parseErr = new Error('Malformed JSON request body.');
        parseErr.status = 400;
        parseErr.code = 'INVALID_JSON';
        reject(parseErr);
      }
    });

    req.on('error', reject);
  });
}

function enrichCandidate(candidate, state) {
  const job = state.jobs.find((j) => j.id === candidate.jobId) || null;
  const skillMatch = job ? computeSkillMatch(candidate.skills, job.skills) : { score: 0, matched: [], missing: [], method: 'deterministic_keyword_overlap' };
  const interviews = state.interviews
    .filter((iv) => iv.candidateId === candidate.id)
    .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor));
  const nextInterview = interviews.find((iv) => iv.status === 'scheduled') || null;
  const noteCount = state.notes.filter((n) => n.candidateId === candidate.id).length;

  return {
    ...candidate,
    jobTitle: job ? job.title : 'Removed Role',
    department: job ? job.department : 'Unknown',
    jobStatus: job ? job.status : 'closed',
    skillMatch,
    nextInterview,
    noteCount,
    allowedNextStages: ALLOWED_TRANSITIONS[candidate.stage] || [],
  };
}

function serveStatic(res, publicDir, pathname, seedPath = null) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: { code: 'BAD_PATH', message: 'Malformed URL path.' } });
    return;
  }

  const segments = decoded.split('/').filter(Boolean);
  if (decoded.includes('\0') || segments.some((part) => part.startsWith('.'))) {
    sendJson(res, 403, { error: { code: 'FORBIDDEN_PATH', message: 'Access to hidden paths is forbidden.' } });
    return;
  }

  // Prevent exposing backend server source or build manifest when dist/ root is used as publicDir.
  if (segments[0] === 'server' || (segments.length === 1 && segments[0] === 'manifest.json')) {
    sendJson(res, 403, { error: { code: 'FORBIDDEN_PATH', message: 'Access to internal server files is forbidden.' } });
    return;
  }

  // Allow static fallback module to read ./data/seed.json in both dev (src/data) and dist (dist/data).
  if (decoded === '/data/seed.json' && seedPath && fs.existsSync(seedPath)) {
    const seedContent = fs.readFileSync(seedPath);
    const seedEtag = `"${crypto.createHash('sha256').update(seedContent).digest('hex').slice(0, 16)}"`;
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      ETag: seedEtag,
      'Content-Length': seedContent.length,
    });
    res.end(seedContent);
    return;
  }

  const normalizedRoot = path.resolve(publicDir);
  const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(normalizedRoot, relPath);

  if (resolved !== normalizedRoot && !resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
    sendJson(res, 403, { error: { code: 'FORBIDDEN_PATH', message: 'Path traversal is not permitted.' } });
    return;
  }

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // Only serve SPA index.html for extension-less browser navigation paths.
    if (path.extname(relPath)) {
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Static asset not found.' } });
      return;
    }
    filePath = path.join(normalizedRoot, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(filePath);
  const etag = `"${crypto.createHash('sha256').update(content).digest('hex').slice(0, 16)}"`;
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=300';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    ETag: etag,
    'Content-Length': content.length,
  });
  res.end(content);
}

export function createTalentFlowServer({
  publicDir,
  seedPath,
  dataFilePath = null,
  enableDemoReset = true,
  enableRequestLogs = false,
  version = '1.0.0',
  now = () => new Date(),
}) {
  const startedAt = now().toISOString();
  const store = new DemoStore({ seedPath, dataFilePath });

  const server = http.createServer(async (req, res) => {
    const reqStart = Date.now();
    const requestId = crypto.randomUUID().slice(0, 8);
    res.setHeader('X-Request-Id', requestId);
    applySecurityHeaders(res);

    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = parsedUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    res.on('finish', () => {
      if (!enableRequestLogs) return;
      // Intentionally omit query params and request bodies to avoid logging emails/notes.
      const entry = {
        ts: new Date().toISOString(),
        requestId,
        method,
        path: pathname,
        status: res.statusCode,
        durationMs: Date.now() - reqStart,
      };
      console.log(JSON.stringify(entry));
    });

    try {
      // Static assets (GET / HEAD only)
      if (!pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: `Method ${method} not allowed.` } });
          return;
        }
        serveStatic(res, publicDir, pathname, seedPath);
        return;
      }

      // Health & Readiness
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          status: 'ok',
          service: 'talentflow-recruitment-portal-demo',
          version,
          synthetic: true,
          startedAt,
          uptimeSeconds: Math.round(process.uptime()),
          enableDemoReset,
          store: store.health(),
        });
        return;
      }

      if (pathname === '/api/ready' && method === 'GET') {
        const health = store.health();
        if (!health.storageHealthy) {
          sendJson(res, 503, { status: 'degraded', storageHealthy: false });
          return;
        }
        sendJson(res, 200, { status: 'ready', storageHealthy: true, timestamp: now().toISOString() });
        return;
      }

      // Reference metadata & licensing inventory summary
      if (pathname === '/api/meta' && method === 'GET') {
        const snap = store.snapshot();
        sendJson(res, 200, {
          meta: snap.meta,
          version,
          enableDemoReset,
          enums: {
            stages: STAGES,
            stageLabels: STAGE_LABELS,
            allowedTransitions: ALLOWED_TRANSITIONS,
            jobStatuses: JOB_STATUSES,
            workModes: WORK_MODES,
            employmentTypes: EMPLOYMENT_TYPES,
            interviewFormats: INTERVIEW_FORMATS,
            departments: DEPARTMENTS,
          },
          licenses: [
            { component: 'TalentFlow Demo Source Code', origin: 'Original implementation', license: 'MIT' },
            { component: 'Synthetic Seed Dataset', origin: 'Generated original fictional records (@example.test)', license: 'CC0-1.0' },
            { component: 'Inline SVG Brand Mark & UI Icons', origin: 'Original hand-authored SVG', license: 'MIT' },
            { component: 'Node.js Runtime Standard Library', origin: 'OpenJS Foundation', license: 'MIT' },
            { component: 'UI Typography', origin: 'Local OS system font stack (zero CDN calls)', license: 'System-provided' },
          ],
        });
        return;
      }

      // Dashboard metrics
      if (pathname === '/api/dashboard' && method === 'GET') {
        const snap = store.snapshot();
        sendJson(res, 200, computeDashboardMetrics(snap, now()));
        return;
      }

      // Jobs list & creation
      if (pathname === '/api/jobs' && method === 'GET') {
        const snap = store.snapshot();
        const statusFilter = cleanString(parsedUrl.searchParams.get('status') || '', 20).toLowerCase();
        const deptFilter = cleanString(parsedUrl.searchParams.get('department') || '', 50);
        const modeFilter = cleanString(parsedUrl.searchParams.get('workMode') || '', 20);
        const query = cleanString(parsedUrl.searchParams.get('q') || '', 80).toLowerCase();

        const applicantCounts = new Map();
        for (const cand of snap.candidates) {
          applicantCounts.set(cand.jobId, (applicantCounts.get(cand.jobId) || 0) + 1);
        }

        const jobs = snap.jobs
          .filter((job) => {
            if (statusFilter && statusFilter !== 'all' && job.status !== statusFilter) return false;
            if (deptFilter && deptFilter !== 'all' && job.department !== deptFilter) return false;
            if (modeFilter && modeFilter !== 'all' && job.workMode !== modeFilter) return false;
            if (query) {
              const hay = `${job.id} ${job.title} ${job.department} ${job.location} ${job.skills.join(' ')}`.toLowerCase();
              if (!hay.includes(query)) return false;
            }
            return true;
          })
          .map((job) => ({
            ...job,
            applicantCount: applicantCounts.get(job.id) || 0,
          }));

        sendJson(res, 200, { jobs, total: jobs.length });
        return;
      }

      if (pathname === '/api/jobs' && method === 'POST') {
        const body = await readJsonBody(req);
        const validated = validateJobPayload(body, { partial: false });
        const created = store.mutate((state) => {
          const ts = now().toISOString();
          const job = {
            id: store.nextId('job', 'JOB'),
            ...validated,
            createdAt: ts,
            updatedAt: ts,
          };
          state.jobs.unshift(job);
          store.recordActivity('job_created', job.id, `New role posted: ${job.title} (${job.id}).`, ts);
          return { ...job, applicantCount: 0 };
        });
        sendJson(res, 201, { job: created });
        return;
      }

      // Single job update
      const jobMatch = pathname.match(/^\/api\/jobs\/(JOB-\d+)$/);
      if (jobMatch) {
        const jobId = jobMatch[1];
        if (method === 'GET') {
          const snap = store.snapshot();
          const job = snap.jobs.find((j) => j.id === jobId);
          if (!job) throw new NotFoundError(`Job ${jobId} was not found.`);
          const applicantCount = snap.candidates.filter((c) => c.jobId === jobId).length;
          sendJson(res, 200, { job: { ...job, applicantCount } });
          return;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const validated = validateJobPayload(body, { partial: true });
          const updated = store.mutate((state) => {
            const job = state.jobs.find((j) => j.id === jobId);
            if (!job) throw new NotFoundError(`Job ${jobId} was not found.`);
            const prevStatus = job.status;
            Object.assign(job, validated, { updatedAt: now().toISOString() });
            const msg =
              validated.status && validated.status !== prevStatus
                ? `${job.title} (${job.id}) status changed from ${prevStatus} to ${validated.status}.`
                : `${job.title} (${job.id}) details updated.`;
            store.recordActivity('job_updated', job.id, msg, job.updatedAt);
            const applicantCount = state.candidates.filter((c) => c.jobId === jobId).length;
            return { ...job, applicantCount };
          });
          sendJson(res, 200, { job: updated });
          return;
        }
      }

      // Candidates list & search
      if (pathname === '/api/candidates' && method === 'GET') {
        const snap = store.snapshot();
        const stageFilter = cleanString(parsedUrl.searchParams.get('stage') || '', 20).toLowerCase();
        const jobFilter = cleanString(parsedUrl.searchParams.get('jobId') || '', 20);
        const sourceFilter = cleanString(parsedUrl.searchParams.get('source') || '', 40);
        const query = cleanString(parsedUrl.searchParams.get('q') || '', 80).toLowerCase();

        const enriched = snap.candidates
          .map((c) => enrichCandidate(c, snap))
          .filter((c) => {
            if (stageFilter && stageFilter !== 'all' && c.stage !== stageFilter) return false;
            if (jobFilter && jobFilter !== 'all' && c.jobId !== jobFilter) return false;
            if (sourceFilter && sourceFilter !== 'all' && c.source !== sourceFilter) return false;
            if (query) {
              const hay = `${c.id} ${c.fullName} ${c.email} ${c.jobTitle} ${c.location} ${c.skills.join(' ')} ${(c.tags || []).join(' ')}`.toLowerCase();
              if (!hay.includes(query)) return false;
            }
            return true;
          })
          .sort((a, b) => Date.parse(b.stageUpdatedAt) - Date.parse(a.stageUpdatedAt));

        sendJson(res, 200, { candidates: enriched, total: enriched.length });
        return;
      }

      // Candidate public application submission
      if (pathname === '/api/applications' && method === 'POST') {
        const body = await readJsonBody(req);
        const validated = validateApplicationPayload(body);

        const created = store.mutate((state) => {
          const job = state.jobs.find((j) => j.id === validated.jobId);
          if (!job) throw new NotFoundError(`Role ${validated.jobId} was not found.`);
          if (job.status !== 'open') {
            throw new ConflictError(`Role ${job.title} (${job.id}) is currently ${job.status} and not accepting applications.`, 'ROLE_NOT_OPEN');
          }
          const duplicate = state.candidates.find(
            (c) => c.jobId === job.id && c.email.toLowerCase() === validated.email
          );
          if (duplicate) {
            throw new ConflictError(`An application for ${job.id} already exists for this email (${duplicate.id}).`, 'DUPLICATE_APPLICATION');
          }

          const ts = now().toISOString();
          const candidate = {
            id: store.nextId('candidate', 'APP'),
            jobId: validated.jobId,
            fullName: validated.fullName,
            email: validated.email,
            location: validated.location,
            source: validated.source,
            stage: 'applied',
            yearsExperience: validated.yearsExperience,
            skills: validated.skills,
            summary: validated.summary,
            appliedAt: ts,
            stageUpdatedAt: ts,
            scores: null,
            tags: ['New', 'Self-Service'],
          };
          state.candidates.unshift(candidate);
          store.recordActivity(
            'application_received',
            candidate.id,
            `${candidate.fullName} applied for ${job.title} (${job.id}).`,
            ts
          );
          return enrichCandidate(candidate, state);
        });

        sendJson(res, 201, {
          receiptId: created.id,
          candidate: created,
          notice: 'Simulated demo application saved locally. No external email was sent.',
        });
        return;
      }

      // Candidate status lookup (requires both receipt ID and matching email)
      if (pathname === '/api/applications/lookup' && method === 'POST') {
        const body = await readJsonBody(req);
        const receiptId = cleanString(body.receiptId, 20).toUpperCase();
        const email = cleanString(body.email, 120).toLowerCase();
        if (!receiptId || !email) {
          throw new ValidationError('Both Receipt ID and email address are required.', {
            receiptId: !receiptId ? 'Receipt ID is required.' : undefined,
            email: !email ? 'Email address is required.' : undefined,
          });
        }
        const snap = store.snapshot();
        const candidate = snap.candidates.find((c) => c.id === receiptId && c.email.toLowerCase() === email);
        if (!candidate) {
          throw new NotFoundError('No simulated application matched that Receipt ID and email.', 'APPLICATION_NOT_FOUND');
        }
        const job = snap.jobs.find((j) => j.id === candidate.jobId);
        const nextInterview = snap.interviews
          .filter((iv) => iv.candidateId === candidate.id && iv.status === 'scheduled')
          .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor))[0] || null;

        sendJson(res, 200, {
          application: {
            receiptId: candidate.id,
            jobId: candidate.jobId,
            jobTitle: job ? job.title : 'Role',
            stage: candidate.stage,
            stageLabel: STAGE_LABELS[candidate.stage],
            appliedAt: candidate.appliedAt,
            stageUpdatedAt: candidate.stageUpdatedAt,
            upcomingInterview: nextInterview
              ? { scheduledFor: nextInterview.scheduledFor, format: nextInterview.format, durationMinutes: nextInterview.durationMinutes }
              : null,
          },
        });
        return;
      }

      // Candidate detail
      const candDetailMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)$/);
      if (candDetailMatch && method === 'GET') {
        const candidateId = candDetailMatch[1];
        const snap = store.snapshot();
        const candidate = snap.candidates.find((c) => c.id === candidateId);
        if (!candidate) throw new NotFoundError(`Candidate ${candidateId} was not found.`);

        const notes = snap.notes
          .filter((n) => n.candidateId === candidateId)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        const interviews = snap.interviews
          .filter((iv) => iv.candidateId === candidateId)
          .sort((a, b) => Date.parse(b.scheduledFor) - Date.parse(a.scheduledFor));
        const timeline = snap.activity.filter((a) => a.entityId === candidateId || interviews.some((iv) => iv.id === a.entityId));

        sendJson(res, 200, {
          candidate: enrichCandidate(candidate, snap),
          notes,
          interviews,
          timeline,
        });
        return;
      }

      // Candidate stage transition
      const stageMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/stage$/);
      if (stageMatch && method === 'PATCH') {
        const candidateId = stageMatch[1];
        const body = await readJsonBody(req);
        const targetStage = cleanString(body.stage, 20).toLowerCase();
        const transitionNote = cleanString(body.note || '', 400);

        const updated = store.mutate((state) => {
          const candidate = state.candidates.find((c) => c.id === candidateId);
          if (!candidate) throw new NotFoundError(`Candidate ${candidateId} was not found.`);
          validateStageTransition(candidate.stage, targetStage);

          const prevStage = candidate.stage;
          const ts = now().toISOString();
          candidate.stage = targetStage;
          candidate.stageUpdatedAt = ts;

          const job = state.jobs.find((j) => j.id === candidate.jobId);
          store.recordActivity(
            'stage_changed',
            candidate.id,
            `${candidate.fullName} moved from ${STAGE_LABELS[prevStage]} to ${STAGE_LABELS[targetStage]} (${job ? job.id : candidate.jobId}).`,
            ts
          );
          if (transitionNote) {
            state.notes.unshift({
              id: store.nextId('note', 'NOTE'),
              candidateId: candidate.id,
              author: 'Workflow Transition (Simulated)',
              content: `[${STAGE_LABELS[prevStage]} → ${STAGE_LABELS[targetStage]}] ${transitionNote}`,
              createdAt: ts,
            });
          }
          return enrichCandidate(candidate, state);
        });

        sendJson(res, 200, { candidate: updated });
        return;
      }

      // Candidate scorecard update
      const scoreMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/scores$/);
      if (scoreMatch && method === 'PUT') {
        const candidateId = scoreMatch[1];
        const body = await readJsonBody(req);
        const scores = validateScorecardPayload(body);

        const updated = store.mutate((state) => {
          const candidate = state.candidates.find((c) => c.id === candidateId);
          if (!candidate) throw new NotFoundError(`Candidate ${candidateId} was not found.`);
          candidate.scores = scores;
          const avg = ((scores.technical + scores.communication + scores.roleFit) / 3).toFixed(1);
          store.recordActivity(
            'scorecard_updated',
            candidate.id,
            `Scorecard updated for ${candidate.fullName} (avg ${avg}/5.0).`,
            now().toISOString()
          );
          return enrichCandidate(candidate, state);
        });

        sendJson(res, 200, { candidate: updated });
        return;
      }

      // Candidate notes
      const noteMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/notes$/);
      if (noteMatch && method === 'POST') {
        const candidateId = noteMatch[1];
        const body = await readJsonBody(req);
        const validated = validateNotePayload(body);

        const note = store.mutate((state) => {
          const candidate = state.candidates.find((c) => c.id === candidateId);
          if (!candidate) throw new NotFoundError(`Candidate ${candidateId} was not found.`);
          const ts = now().toISOString();
          const created = {
            id: store.nextId('note', 'NOTE'),
            candidateId,
            author: validated.author,
            content: validated.content,
            createdAt: ts,
          };
          state.notes.unshift(created);
          store.recordActivity('note_added', candidateId, `Recruiter note added for ${candidate.fullName}.`, ts);
          return created;
        });

        sendJson(res, 201, { note });
        return;
      }

      // Schedule interview
      const interviewMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/interviews$/);
      if (interviewMatch && method === 'POST') {
        const candidateId = interviewMatch[1];
        const body = await readJsonBody(req);
        const validated = validateInterviewPayload(body, { now: now() });

        const created = store.mutate((state) => {
          const candidate = state.candidates.find((c) => c.id === candidateId);
          if (!candidate) throw new NotFoundError(`Candidate ${candidateId} was not found.`);
          const interview = {
            id: store.nextId('interview', 'INT'),
            candidateId,
            jobId: candidate.jobId,
            ...validated,
            status: 'scheduled',
          };
          state.interviews.push(interview);
          const dateLabel = interview.scheduledFor.slice(0, 10);
          store.recordActivity(
            'interview_scheduled',
            interview.id,
            `Interview scheduled with ${candidate.fullName} for ${dateLabel} (simulated).`,
            now().toISOString()
          );
          return interview;
        });

        sendJson(res, 201, {
          interview: created,
          notice: 'Simulated interview booked locally. No calendar invitation was sent.',
        });
        return;
      }

      // Audit log
      if (pathname === '/api/audit' && method === 'GET') {
        const snap = store.snapshot();
        sendJson(res, 200, {
          generatedAt: now().toISOString(),
          synthetic: true,
          count: snap.activity.length,
          events: snap.activity,
        });
        return;
      }

      // CSV export (OWASP formula-injection safe)
      if (pathname === '/api/export/candidates.csv' && method === 'GET') {
        const snap = store.snapshot();
        const csv = serializeCandidatesCsv(snap);
        sendText(res, 200, csv, 'text/csv; charset=utf-8', {
          'Content-Disposition': 'attachment; filename="talentflow-synthetic-candidates.csv"',
          'Cache-Control': 'no-store',
        });
        return;
      }

      // Admin demo reset
      if (pathname === '/api/admin/reset' && method === 'POST') {
        if (!enableDemoReset) {
          sendJson(res, 403, { error: { code: 'RESET_DISABLED', message: 'Demo reset is disabled in this environment.' } });
          return;
        }
        const confirmHeader = String(req.headers['x-demo-confirm'] || '');
        if (confirmHeader !== 'reset') {
          sendJson(res, 400, {
            error: {
              code: 'CONFIRMATION_REQUIRED',
              message: 'Include header X-Demo-Confirm: reset to restore synthetic seed data.',
            },
          });
          return;
        }
        const snap = store.reset();
        sendJson(res, 200, {
          status: 'reset',
          message: 'Demo state restored to original synthetic seed data.',
          counts: {
            jobs: snap.jobs.length,
            candidates: snap.candidates.length,
            interviews: snap.interviews.length,
          },
        });
        return;
      }

      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `No API route for ${method} ${pathname}.` } });
    } catch (err) {
      if (err instanceof ValidationError) {
        sendJson(res, 400, { error: { code: err.code, message: err.message, fields: err.fields } });
        return;
      }
      if (err instanceof NotFoundError) {
        sendJson(res, 404, { error: { code: err.code, message: err.message } });
        return;
      }
      if (err instanceof ConflictError) {
        sendJson(res, 409, { error: { code: err.code, message: err.message } });
        return;
      }
      if (err && typeof err.status === 'number') {
        const extraHeaders = err.status === 413 ? { Connection: 'close' } : {};
        sendJson(res, err.status, { error: { code: err.code || 'REQUEST_ERROR', message: err.message } }, extraHeaders);
        return;
      }
      console.error(JSON.stringify({ ts: new Date().toISOString(), requestId, error: err?.message || 'Unhandled server error' }));
      sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error occurred.' } });
    }
  });

  return { server, store };
}
