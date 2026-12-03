import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = dirname(fileURLToPath(import.meta.url));

function scanFiles(dir, out) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      scanFiles(fullPath, out);
      continue;
    }
    if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(extname(entry.name))) {
      out.push(fullPath);
    }
  }
}

function hasResolvableTarget(basePath) {
  const withoutJs = basePath.replace(/\.js$/u, '');
  const candidates = [
    withoutJs,
    `${withoutJs}.ts`,
    `${withoutJs}.tsx`,
    `${withoutJs}.js`,
    `${withoutJs}.jsx`,
    `${withoutJs}.mjs`,
    `${withoutJs}.cjs`,
    join(withoutJs, 'index.ts'),
    join(withoutJs, 'index.tsx'),
    join(withoutJs, 'index.js'),
  ];
  return candidates.some(candidate => existsSync(candidate));
}

function collectMissingRelativeImports() {
  const files = [];
  scanFiles(join(packageRoot, 'src'), files);
  scanFiles(join(packageRoot, 'vendor'), files);
  const missing = [];
  const seen = new Set();
  const pattern =
    /(?:import|export)\s+[\s\S]*?from\s+['"](\.\.?\/[^'"]+)['"]|require\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g;

  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) {
      const specifier = match[1] ?? match[2];
      if (!specifier) continue;
      const target = resolve(dirname(file), specifier);
      if (hasResolvableTarget(target)) continue;
      const key = `${file} -> ${specifier}`;
      if (seen.has(key)) continue;
      seen.add(key);
      missing.push({ importer: file, specifier });
    }
  }

  return missing.sort((a, b) =>
    `${a.importer}:${a.specifier}`.localeCompare(`${b.importer}:${b.specifier}`),
  );
}

// npm runs prepack for both publishing and offline tarball creation.
const missingImports = collectMissingRelativeImports();
if (missingImports.length > 0) {
  console.error(`Relative import check failed: ${missingImports.length} missing target(s) (showing up to 20).`);
  for (const item of missingImports.slice(0, 20)) {
    console.error(`- ${relative(packageRoot, item.importer)} -> ${item.specifier}`);
  }
  process.exit(1);
}

console.log('Relative import check passed.');
