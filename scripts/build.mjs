
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function collectFiles(dir, baseDir = dir) {
  const files = [];

  if (!fs.existsSync(dir)) return files;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...collectFiles(full, baseDir));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }

  return files.sort();
}

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const publicDir = path.join(srcDir, 'public');

if (!fs.existsSync(path.join(publicDir, 'index.html'))) {
  throw new Error('src/public/index.html not found');
}

// Copy frontend to dist root so dist/ can be deployed directly to GitHub Pages
fs.cpSync(publicDir, distDir, { recursive: true });

// Disable Jekyll processing on GitHub Pages
fs.writeFileSync(path.join(distDir, '.nojekyll'), '', 'utf8');

for (const subdir of ['server', 'data']) {
  const from = path.join(srcDir, subdir);
  if (fs.existsSync(from)) {
    fs.cpSync(from, path.join(distDir, subdir), { recursive: true });
  }
}

const files = collectFiles(distDir);

const artifacts = files.map((relPath) => {
  const buf = fs.readFileSync(path.join(distDir, relPath));

  return {
    path: relPath,
    bytes: buf.length,
    sha256: sha256(buf),
  };
});

const manifest = {
  name: pkg.name,
  version: pkg.version,
  license: pkg.license,
  builtAt: new Date().toISOString(),
  nodeVersion: process.version,
  externalRuntimeDependencies: 0,
  totalFiles: artifacts.length,
  totalBytes: artifacts.reduce((sum, item) => sum + item.bytes, 0),
  artifacts,
};

fs.writeFileSync(
  path.join(distDir, 'manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf8'
);

console.log(`Build complete: ${manifest.totalFiles} files`);
