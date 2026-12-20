import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const errors = [];

const manifestPath = path.join(distDir, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.error('FAIL: dist/manifest.json does not exist. Run npm run build first.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// 1. Verify SHA-256 integrity of every built file
for (const artifact of manifest.artifacts) {
  const fullPath = path.join(distDir, artifact.path);
  if (!fs.existsSync(fullPath)) {
    errors.push(`Missing artifact: ${artifact.path}`);
    continue;
  }
  const buf = fs.readFileSync(fullPath);
  const digest = crypto.createHash('sha256').update(buf).digest('hex');
  if (digest !== artifact.sha256) {
    errors.push(`Checksum mismatch for ${artifact.path}`);
  }
  if (buf.length !== artifact.bytes) {
    errors.push(`Size mismatch for ${artifact.path}`);
  }
}

// 2. Verify zero external URLs / CDNs / inline styles / innerHTML in public assets
const publicDir = fs.existsSync(path.join(distDir, 'public', 'index.html'))
  ? path.join(distDir, 'public')
  : distDir;
const urlRegex = /https?:\/\/[^\s"'<>)]+/gi;
const allowedNamespaces = new Set(['http://www.w3.org/2000/svg']);

for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const fileName = entry.name;
  if (fileName === 'manifest.json' || fileName.startsWith('.')) continue;
  const fullPath = path.join(publicDir, fileName);
  const content = fs.readFileSync(fullPath, 'utf8');
  const matches = content.match(urlRegex) || [];
  for (const url of matches) {
    if (!allowedNamespaces.has(url)) {
      errors.push(`Disallowed external URL in ${fileName}: ${url}`);
    }
  }
  if (fileName.endsWith('.js') && /\.innerHTML\s*=/.test(content)) {
    errors.push(`Unsafe innerHTML assignment detected in ${fileName}`);
  }
  if (fileName.endsWith('.html')) {
    if (/\sstyle\s*=/i.test(content) || /<style[\s>]/i.test(content)) {
      errors.push(`Inline style detected in ${fileName} (violates strict CSP style-src 'self')`);
    }
    if (/(?:href|src)="\/(?!\/)/.test(content)) {
      errors.push(`Root-relative asset path detected in ${fileName} (breaks GitHub Pages subpaths; use ./)`);
    }
  }
}

for (const requiredFile of ['index.html', 'styles.css', 'app.js', 'local-api.js', 'favicon.svg']) {
  if (!fs.existsSync(path.join(publicDir, requiredFile))) {
    errors.push(`Missing frontend asset: ${requiredFile}`);
  }
}

// 3. Verify synthetic seed data uses reserved .test domain only
const seed = JSON.parse(fs.readFileSync(path.join(distDir, 'data', 'seed.json'), 'utf8'));
if (!seed.meta?.synthetic) {
  errors.push('Seed dataset missing meta.synthetic=true flag');
}
for (const candidate of seed.candidates || []) {
  if (!String(candidate.email || '').endsWith('@example.test')) {
    errors.push(`Candidate ${candidate.id} uses non-synthetic email domain: ${candidate.email}`);
  }
}

// 4. Verify zero runtime dependencies in package.json
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
  errors.push('Unexpected third-party runtime dependencies present in package.json');
}

if (errors.length > 0) {
  console.error('Bundle verification FAILED:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(
  `PASS: Verified ${manifest.artifacts.length} artifacts, SHA-256 digests, zero external CDNs/URLs, zero innerHTML, zero inline styles, synthetic @example.test seed data, and zero third-party deps.`
);
