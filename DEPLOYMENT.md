# Deployment Guide — TalentFlow Recruitment Portal (Simulated Demo)

## 1. Local Production Deployment (Executed & Verified)

Prerequisites: Node.js `>=20.0.0` (verified on `v26.2.0`). Zero `npm install` needed because there are no third-party dependencies.

```powershell
# 1. Build deterministic production bundle into dist/
npm run build

# 2. Verify SHA-256 manifest, zero external URLs, strict CSP readiness, synthetic data compliance
npm run verify:bundle

# 3. Run unit, API integration, security, and bundle test suites
npm test

# 4. Start production server (default: http://127.0.0.1:4173)
$env:NODE_ENV = 'production'
$env:HOST = '127.0.0.1'
$env:PORT = '4173'
$env:DATA_FILE = './runtime/demo-state.json'
npm start
```

In a second terminal, run the live smoke check:

```powershell
npm run smoke
```

## 2. Environment Variables

See `.env.example` for all supported variables:

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind interface (`0.0.0.0` for containers/cloud hosts) |
| `PORT` | `4173` | Listening HTTP port |
| `NODE_ENV` | `production` | Runtime mode |
| `DATA_FILE` | `./runtime/demo-state.json` | Writable path for atomic JSON persistence |
| `ENABLE_DEMO_RESET` | `true` (unless `NODE_ENV=strict-production`) | Enables `POST /api/admin/reset` with `X-Demo-Confirm: reset` |
| `ENABLE_REQUEST_LOGS` | `true` | Emits PII-redacted JSON request logs to stdout |

## 3. Cloud Deployment Blueprints (Provided, Not Executed Locally)

No cloud accounts or Docker daemon were connected in the authoring environment, so the following configs are provided ready for deployment:

### Container (`Dockerfile`)
- Multi-stage `node:22-alpine` build running `npm run build && npm run verify:bundle`
- Non-root user (`appuser`)
- Built-in `HEALTHCHECK` hitting `/api/ready`
- Note: Docker build was **not** executed locally because Docker is not installed.

```bash
docker build -t talentflow-demo .
docker run -p 4173:4173 -e ENABLE_DEMO_RESET=true talentflow-demo
```

### Render (`render.yaml`)
Push this repo to GitHub/GitLab and create a Blueprint from `render.yaml`. Note that Render's free tier uses ephemeral `/tmp` storage, so demo changes reset on redeploy/spin-down unless attached to a persistent disk.

### PaaS / Procfile (`Procfile`)
Runs `HOST=0.0.0.0 node dist/server/index.js`. On Windows PowerShell, set `$env:HOST='0.0.0.0'` separately.

## 4. Reset & Rollback

- **Reset synthetic data via UI**: Open **Data & Governance → Reset Synthetic Demo Data**.
- **Reset via API**: `POST /api/admin/reset` with header `X-Demo-Confirm: reset`.
- **Clean state rollback**: Stop the server, delete `./runtime/demo-state.json`, and restart `npm start` (re-seeds cleanly from `dist/data/seed.json`).
