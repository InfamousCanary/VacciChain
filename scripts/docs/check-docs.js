#!/usr/bin/env node
'use strict';

/**
 * Documentation checker (backlog #151).
 *
 * Verifies, WITHOUT executing anything from the documents:
 *   1. internal Markdown links: the target file/directory exists and, for
 *      `#anchor` fragments into Markdown files, the heading exists;
 *   2. documented commands (fenced shell blocks): `make <target>` exists in a
 *      Makefile, `npm run <script>` exists in a package.json, and script paths
 *      used with `node` / `bash` / `sh` / `./` exist;
 *   3. (opt-in, `--external`) external http(s) links, with a hard cap on the
 *      number of URLs, per-request timeouts, limited concurrency and one retry.
 *      Only definite dead links (404/410) are errors; timeouts, 5xx, 429 and
 *      network failures are warnings so the check is not flaky.
 *
 * Usage:
 *   node scripts/docs/check-docs.js                    # every Markdown file
 *   node scripts/docs/check-docs.js --files list.txt   # only files listed (one per line)
 *   node scripts/docs/check-docs.js --external [--max-external 40]
 *   node scripts/docs/check-docs.js --warn-only        # report problems but exit 0
 *
 * See docs/docs-ci.md.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'coverage', 'target', 'dist', 'build', '.terraform', '.next',
]);
const SHELL_LANGS = new Set(['', 'bash', 'sh', 'shell', 'console', 'zsh']);
const SCRIPT_DIRS = ['', 'backend', 'frontend', 'contracts', 'python-service', 'scripts'];

// ── arguments ───────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const opts = { files: null, external: false, maxExternal: 40, warnOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--files') opts.files = argv[++i];
    else if (a === '--external') opts.external = true;
    else if (a === '--max-external') opts.maxExternal = Number.parseInt(argv[++i], 10) || 40;
    else if (a === '--warn-only') opts.warnOnly = true;
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

// ── file discovery ──────────────────────────────────────────────────────────
function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const allFiles = walk(ROOT, []);
const markdownFiles = allFiles.filter((f) => f.toLowerCase().endsWith('.md'));
const relative = (f) => path.relative(ROOT, f).split(path.sep).join('/');

// ── Markdown helpers ────────────────────────────────────────────────────────
/** Split a document into prose lines and fenced code blocks. */
function parseMarkdown(text) {
  const lines = text.split(/\r?\n/);
  const prose = []; // { line, text }
  const blocks = []; // { lang, startLine, lines: [{ line, text }] }
  let fence = null;
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const m = /^\s{0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)/.exec(raw);
    if (fence) {
      if (m && m[1][0] === fence.char && m[1].length >= fence.len && m[2] === '') {
        blocks.push(fence.block);
        fence = null;
      } else {
        fence.block.lines.push({ line: lineNo, text: raw });
      }
      return;
    }
    if (m) {
      fence = {
        char: m[1][0],
        len: m[1].length,
        block: { lang: m[2].toLowerCase(), startLine: lineNo, lines: [] },
      };
      return;
    }
    prose.push({ line: lineNo, text: raw });
  });
  if (fence) blocks.push(fence.block);
  return { prose, blocks };
}

/** GitHub-style heading slug. */
function slugify(heading) {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*~]/g, '')
    .replace(/<[^>]+>/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const anchors = new Set();
  const counts = new Map();
  const { prose } = parseMarkdown(fs.readFileSync(file, 'utf8'));
  for (const { text } of prose) {
    const h = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(text);
    if (h) {
      const base = slugify(h[1]);
      const n = counts.get(base) || 0;
      counts.set(base, n + 1);
      anchors.add(n === 0 ? base : `${base}-${n}`);
    }
    for (const a of text.matchAll(/<a\s+[^>]*(?:name|id)=["']([^"']+)["']/gi)) anchors.add(a[1]);
  }
  anchorCache.set(file, anchors);
  return anchors;
}

/** Remove inline code spans so links inside them are ignored. */
function stripInlineCode(text) {
  return text.replace(/(`+)[^`]*?\1/g, '');
}

/** Extract link targets from one prose line. */
function linkTargetsOf(text) {
  const clean = stripInlineCode(text);
  const targets = [];
  for (const m of clean.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
    targets.push(m[1].replace(/^<|>$/g, ''));
  }
  const ref = /^\s{0,3}\[[^\]]+\]:\s*(<[^>]+>|\S+)/.exec(clean);
  if (ref) targets.push(ref[1].replace(/^<|>$/g, ''));
  for (const m of clean.matchAll(/<(https?:\/\/[^>\s]+)>/g)) targets.push(m[1]);
  return targets;
}

// ── result collection ───────────────────────────────────────────────────────
const problems = []; // { level: 'error' | 'warning', file, line, message }
function report(level, file, line, message) {
  problems.push({ level, file: relative(file), line, message });
}

// ── 1. internal links ───────────────────────────────────────────────────────
function checkInternalLinks(file, prose) {
  for (const { line, text } of prose) {
    for (const target of linkTargetsOf(text)) {
      if (/^(https?:|mailto:|tel:|data:|ftp:)/i.test(target)) continue;
      if (/[<>{}$]/.test(target)) continue; // placeholders like <owner>
      const hashIdx = target.indexOf('#');
      const rawPath = hashIdx === -1 ? target : target.slice(0, hashIdx);
      const fragment = hashIdx === -1 ? '' : target.slice(hashIdx + 1);

      let decodedPath = rawPath;
      let decodedFragment = fragment;
      try {
        decodedPath = decodeURIComponent(rawPath);
        decodedFragment = decodeURIComponent(fragment);
      } catch (_) { /* keep raw */ }

      let resolved = file;
      if (decodedPath) {
        resolved = decodedPath.startsWith('/')
          ? path.join(ROOT, decodedPath)
          : path.resolve(path.dirname(file), decodedPath);
        if (!resolved.startsWith(ROOT) || !fs.existsSync(resolved)) {
          report('error', file, line, `broken link: "${target}" does not exist`);
          continue;
        }
      }
      if (decodedFragment && resolved.toLowerCase().endsWith('.md') && fs.statSync(resolved).isFile()) {
        if (!anchorsOf(resolved).has(decodedFragment.toLowerCase())) {
          report('error', file, line, `broken anchor: "#${decodedFragment}" not found in ${relative(resolved)}`);
        }
      }
    }
  }
}

// ── 2. documented commands ──────────────────────────────────────────────────
function makeTargets() {
  const targets = new Set();
  for (const f of allFiles.filter((p) => /(^|\/)(Makefile|makefile|GNUmakefile)$/.test(relative(p)))) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/^([A-Za-z0-9_.-]+)\s*:(?!=)/gm)) targets.add(m[1]);
  }
  return targets;
}

function npmScripts() {
  const scripts = new Set();
  for (const f of allFiles.filter((p) => p.endsWith(`${path.sep}package.json`))) {
    try {
      Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')).scripts || {}).forEach((s) => scripts.add(s));
    } catch (_) { /* ignore unparsable package.json */ }
  }
  return scripts;
}

const MAKE_TARGETS = makeTargets();
const NPM_SCRIPTS = npmScripts();

function scriptExists(token, cwd) {
  const candidates = [cwd, ...SCRIPT_DIRS.map((d) => path.join(ROOT, d))];
  return candidates.some((base) => fs.existsSync(path.resolve(base, token)));
}

function isPlaceholder(token) {
  return /[<>{}$*]/.test(token) || token.startsWith('-');
}

function checkCommands(file, block) {
  if (!SHELL_LANGS.has(block.lang)) return;
  let cwd = ROOT;
  for (const { line, text } of block.lines) {
    const cmd = text.trim().replace(/^\$\s+/, '');
    if (!cmd || cmd.startsWith('#')) continue;
    // Only the first command of a line is inspected; pipes and `&&` chains are not parsed.
    const tokens = cmd.split(/\s+/);

    if (tokens[0] === 'cd' && tokens[1] && !isPlaceholder(tokens[1])) {
      const next = path.resolve(cwd, tokens[1]);
      if (next.startsWith(ROOT) && fs.existsSync(next)) cwd = next;
      continue;
    }

    if (tokens[0] === 'make') {
      const targets = [];
      for (let i = 1; i < tokens.length; i += 1) {
        const t = tokens[i];
        if (t === '-C') { i += 1; continue; }
        if (t.startsWith('-') || t.includes('=') || t === '&&' || t === '\\' || t.startsWith('|')) {
          if (t === '&&' || t.startsWith('|')) break;
          continue;
        }
        if (isPlaceholder(t)) continue;
        targets.push(t);
      }
      for (const t of targets) {
        if (!MAKE_TARGETS.has(t)) report('error', file, line, `documented command "make ${t}": no such Makefile target`);
      }
    } else if (tokens[0] === 'npm' && (tokens[1] === 'run' || tokens[1] === 'run-script')) {
      const script = tokens.slice(2).find((t) => !t.startsWith('-'));
      if (script && !isPlaceholder(script) && !NPM_SCRIPTS.has(script)) {
        report('error', file, line, `documented command "npm run ${script}": no such script in any package.json`);
      }
    } else if (['node', 'bash', 'sh', 'python', 'python3'].includes(tokens[0]) && !tokens.includes('-c') && !tokens.includes('-e')) {
      const target = tokens.slice(1).find((t) => !t.startsWith('-'));
      if (target && !isPlaceholder(target) && /[./]/.test(target) && !scriptExists(target, cwd)) {
        report('error', file, line, `documented command "${tokens[0]} ${target}": file does not exist`);
      }
    } else if (/^\.\/[\w./-]+$/.test(tokens[0])) {
      if (!scriptExists(tokens[0], cwd)) {
        report('error', file, line, `documented command "${tokens[0]}": file does not exist`);
      }
    }
  }
}

// ── 3. external links (bounded) ─────────────────────────────────────────────
const SKIP_HOSTS = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|.*\.local|.*\.internal|(.*\.)?example\.(com|org|net)|.*\.example)$/i;

async function request(url, method, signal) {
  return fetch(url, { method, redirect: 'follow', signal, headers: { 'user-agent': 'vaccichain-docs-check/1.0' } });
}

async function probe(url) {
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      let res = await request(url, 'HEAD', controller.signal);
      if ([403, 405, 501].includes(res.status)) res = await request(url, 'GET', controller.signal);
      return { status: res.status };
    } catch (err) {
      return { error: err.name === 'AbortError' ? 'timed out' : err.message };
    } finally {
      clearTimeout(timer);
    }
  };
  let result = await attempt();
  if (result.error || result.status >= 500 || result.status === 429) {
    await new Promise((r) => setTimeout(r, 1000));
    result = await attempt();
  }
  return result;
}

async function checkExternal(urlSources, maxExternal) {
  const urls = [...urlSources.keys()].filter((u) => {
    try {
      const { hostname } = new URL(u);
      return !SKIP_HOSTS.test(hostname) && !/[<>{}$]/.test(u);
    } catch (_) {
      return false;
    }
  });
  const selected = urls.slice(0, maxExternal);
  if (urls.length > selected.length) {
    console.log(`External links: checking the first ${selected.length} of ${urls.length} (cap ${maxExternal}).`);
  }
  let next = 0;
  async function worker() {
    while (next < selected.length) {
      const url = selected[next++];
      const result = await probe(url);
      const [first] = urlSources.get(url);
      if (result.status === 404 || result.status === 410) {
        report('error', first.file, first.line, `dead external link (HTTP ${result.status}): ${url}`);
      } else if (result.error) {
        report('warning', first.file, first.line, `external link not checked (${result.error}): ${url}`);
      } else if (result.status >= 400) {
        report('warning', first.file, first.line, `external link returned HTTP ${result.status} (not treated as dead): ${url}`);
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
}

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  const opts = parseArgs(process.argv.slice(2));

  let files = markdownFiles;
  if (opts.files) {
    const listed = fs.readFileSync(opts.files, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    files = listed
      .map((f) => path.resolve(ROOT, f))
      .filter((f) => f.toLowerCase().endsWith('.md') && fs.existsSync(f));
  }
  console.log(`Checking ${files.length} Markdown file(s).`);

  const externalSources = new Map(); // url -> [{ file, line }]
  for (const file of files) {
    const { prose, blocks } = parseMarkdown(fs.readFileSync(file, 'utf8'));
    checkInternalLinks(file, prose);
    blocks.forEach((b) => checkCommands(file, b));
    if (opts.external) {
      for (const { line, text } of prose) {
        for (const t of linkTargetsOf(text)) {
          if (/^https?:\/\//i.test(t)) {
            const url = t.replace(/#.*$/, '');
            if (!externalSources.has(url)) externalSources.set(url, []);
            externalSources.get(url).push({ file, line });
          }
        }
      }
    }
  }
  if (opts.external) await checkExternal(externalSources, opts.maxExternal);

  const errors = problems.filter((p) => p.level === 'error');
  const warnings = problems.filter((p) => p.level === 'warning');
  for (const p of problems) {
    const level = p.level === 'error' && !opts.warnOnly ? 'error' : 'warning';
    console.log(`::${level} file=${p.file},line=${p.line}::${p.message}`);
    console.log(`${p.level.toUpperCase()} ${p.file}:${p.line} ${p.message}`);
  }
  console.log(`\nDocs check finished: ${errors.length} error(s), ${warnings.length} warning(s).`);
  process.exit(errors.length > 0 && !opts.warnOnly ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
