# TalentFlow — Recruitment Portal (Simulated Demo)

Self-contained simulated recruitment portal built with **zero third-party runtime dependencies**, strict Content Security Policy, atomic JSON persistence, automated tests, and 100% synthetic `@example.test` data.

> **Notice:** This is a simulated demo. All roles, candidates, emails (`@example.test`), interviews, scorecards, and notes are fictional synthetic records generated strictly for demonstration purposes. Do not enter real personal data.

## Quick Start

```powershell
npm run build
npm run verify:bundle
npm test
npm start
# Open http://127.0.0.1:4173
```

Verify a running instance:

```powershell
npm run smoke
```

## Capabilities

- **Overview Dashboard**: Live KPIs, SVG horizontal hiring funnel, upcoming simulated interviews, department pipeline load, and audit activity feed.
- **Open Roles**: Search and filter by status/department/work mode, create new validated roles, update role status (`open` / `paused` / `closed`), and jump directly to applicants.
- **Candidate Pipeline**: Toggle between drag-and-drop Kanban Board and Table views, search and filter candidates, enforce valid stage transitions (`ALLOWED_TRANSITIONS`), and review transparent keyword-overlap match scores.
- **Candidate Detail Drawer**: Inspect matched vs. missing required skills, transition stages with audit notes, score Technical/Communication/Role Fit (1–5), schedule simulated future interviews, add recruiter notes, and view the candidate timeline.
- **Careers Portal (Simulated)**: Public-facing application form with synthetic-data confirmation checkbox, duplicate-application guard, receipt ID issuance, and privacy-scoped status lookup (`Receipt ID + Email`).
- **Data & Governance**: Formula-injection-safe CSV export, JSON audit log export, live `/api/health` and `/api/ready` status, built-in license/provenance inventory, and guarded reset to the synthetic seed baseline.

## Key Documentation

- [ASSUMPTIONS_AND_DECISIONS.md](ASSUMPTIONS_AND_DECISIONS.md) — Assumptions, architectural decisions, compliance boundary, and known limitations.
- [ASSET_INVENTORY.md](ASSET_INVENTORY.md) — Supplied/licensed origin inventory and automated verification rules.
- [DEPLOYMENT.md](DEPLOYMENT.md) — Local production startup, environment variables, container/PaaS blueprints, and rollback guide.
- [VALIDATION_REPORT.md](VALIDATION_REPORT.md) — Executed test, build, smoke-check, and browser verification evidence.
- [LICENSE](LICENSE) — MIT License.
