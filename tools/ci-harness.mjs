#!/usr/bin/env node
/* ─────────────────────────────────────────────────────────────────────────────
   ci-harness.mjs — run tools/harness.html headlessly and exit non-zero on a
   regression. This is what GitHub Actions calls; see .github/workflows/harness.yml.

   Why a Node script when the repo has no package manager: the harness is a
   browser page (it loads game pages in an iframe and evals inside them), so
   running it needs a real browser. Nothing about the GAME gains a dependency —
   this file and puppeteer exist only in CI and in whatever checkout chooses to
   run them. serve.ps1 remains the local path on Windows.

   Usage:
     node tools/ci-harness.mjs                 # all scenarios
     node tools/ci-harness.mjs --only <id>     # one scenario
     node tools/ci-harness.mjs --headful       # watch it run
     node tools/ci-harness.mjs --port 8124

   Exit codes:
     0  no regression (known-open checks may still be failing — that is their job)
     1  a check failed, or a scenario errored
     2  the harness never finished (page threw during init — console is dumped)
   ───────────────────────────────────────────────────────────────────────────── */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');            // repo root — the game is served from here

/* ── args ──────────────────────────────────────────────────────────────── */
const argv = process.argv.slice(2);
const argOf = (flag, dflt) => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const PORT     = Number(argOf('--port', 8123));
const ONLY     = argOf('--only', null);
const HEADFUL  = argv.includes('--headful');
const TIMEOUT_MS = Number(argOf('--timeout', 300000));   // whole run, not per scenario

/* ── static server ─────────────────────────────────────────────────────────
   Same contract as serve.ps1: 127.0.0.1, no-store, path-traversal guarded.
   The harness must be same-origin with the game (it evals into the iframe),
   and file:// cannot load the CDN deps, so an HTTP origin is mandatory. */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.mjs':  'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.ico':  'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function serve() {
  const server = http.createServer(async (req, res) => {
    try {
      let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
      if (rel === '') rel = 'index.html';
      const abs = path.resolve(ROOT, rel);
      if (!abs.startsWith(ROOT + path.sep) && abs !== ROOT) {   // traversal guard
        res.writeHead(403).end('forbidden');
        return;
      }
      const st = await fsp.stat(abs).catch(() => null);
      if (!st || !st.isFile()) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(abs).pipe(res);
    } catch (e) {
      res.writeHead(500).end(String(e && e.message));
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

/* ── main ──────────────────────────────────────────────────────────────── */
const log = (...a) => console.log(...a);
const pageLog = [];          // console + pageerror, dumped only when something is wrong

let server, browser, exitCode = 0;
try {
  server = await serve();
  const base = `http://127.0.0.1:${PORT}`;
  log(`serving ${ROOT}`);
  log(`  at ${base}`);

  const puppeteer = (await import('puppeteer')).default;
  browser = await puppeteer.launch({
    headless: !HEADFUL,
    args: [
      '--no-sandbox',                    // required on CI runners
      '--disable-setuid-sandbox',
      '--enable-unsafe-swiftshader',     // Phaser wants WebGL; SwiftShader provides it
      '--window-size=1280,900',
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });

  page.on('console', m => pageLog.push(`  [${m.type()}] ${m.text()}`));
  page.on('pageerror', e => pageLog.push(`  [pageerror] ${e.message}`));
  page.on('requestfailed', r => pageLog.push(`  [reqfail] ${r.url().slice(0, 120)} — ${r.failure()?.errorText}`));

  /* Block the satellite tiles and web fonts. They are purely cosmetic, no check
     asserts on them, and they are several hundred requests of third-party
     network per run — the single largest source of CI flake. Leaflet tolerates
     tile errors. The CDN deps (Leaflet, Phaser) are NOT blocked: without them
     the pages throw during init and every scenario fails. */
  await page.setRequestInterception(true);
  page.on('request', r => {
    const u = r.url();
    if (/mt\d*\.google\.com\/vt|fonts\.(googleapis|gstatic)\.com/.test(u)) return r.abort();
    return r.continue();
  });

  const url = ONLY
    ? `${base}/tools/harness.html?only=${encodeURIComponent(ONLY)}`
    : `${base}/tools/harness.html?auto=1`;
  log(`driving ${url}\n`);

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try {
    await page.waitForFunction('window.__PTL_HARNESS_DONE === true',
                               { timeout: TIMEOUT_MS, polling: 500 });
  } catch {
    log('TIMEOUT — the harness never set __PTL_HARNESS_DONE.');
    log('Usually the harness page itself threw. Page console follows:\n');
    log(pageLog.join('\n') || '  (nothing captured)');
    process.exitCode = 2;
    throw new Error('__halt__');
  }

  const res = await page.evaluate(() => window.__PTL_HARNESS);
  if (!res) { log('harness finished but reported no result object'); process.exitCode = 2; throw new Error('__halt__'); }

  /* ── report ──────────────────────────────────────────────────────────── */
  const lines = [];
  for (const s of res.scenarios) {
    const state = s.error ? 'ERROR' : s.fail ? 'FAIL' : s.fixed ? 'FIXED?' : s.known ? 'PASS*' : 'PASS';
    lines.push(`${state.padEnd(6)} ${s.id}  —  ${s.title}`);
    if (s.error) lines.push(`         ! ${s.error}`);
    for (const c of s.checks) {
      if (c.known && !c.ok) continue;                       // expected; stays quiet
      if (c.ok && !c.known) continue;                       // plain pass; stays quiet
      const tag = c.known ? 'NOW PASSING' : 'FAILED';
      lines.push(`         ${tag}: ${c.name}`);
      lines.push(`           expect ${JSON.stringify(c.expect)}`);
      lines.push(`           got    ${JSON.stringify(c.got)}`);
      if (c.note) lines.push(`           ${c.note}`);
    }
  }
  const summary =
    `${res.passed} passed, ${res.failed} failed, ${res.known} known-open, ` +
    `${res.nowFixed} now-fixed, ${res.errors} scenario error(s), ` +
    `across ${res.scenarios.length} scenario(s)`;

  log(lines.join('\n'));
  log(`\n${summary}`);

  if (res.nowFixed) {
    log('\nNOTE: a `known` check is now passing. The defect it documents looks');
    log('fixed — drop the `known` field in tools/scenarios.js so it guards the fix.');
  }
  if (res.failed || res.errors) {
    exitCode = 1;
    log('\nREGRESSION. Page console follows:\n');
    log(pageLog.join('\n') || '  (nothing captured)');
  }

  await fsp.writeFile(path.join(ROOT, 'harness-result.json'), JSON.stringify(res, null, 1));

  /* GitHub renders this under the job, so a red check is readable without
     opening the log. */
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      `### Audit harness — ${(res.failed || res.errors) ? ':x: regression' : res.nowFixed ? ':warning: a known check now passes' : ':white_check_mark: green'}`,
      '',
      `\`\`\`\n${summary}\n\`\`\``,
      '',
      '```',
      lines.join('\n') || '(all green)',
      '```',
    ].join('\n');
    await fsp.appendFile(process.env.GITHUB_STEP_SUMMARY, md + '\n');
  }
} catch (e) {
  if (e.message !== '__halt__') {
    console.error('\nrunner failed:', e && e.stack || e);
    if (pageLog.length) console.error('\nPage console:\n' + pageLog.join('\n'));
    exitCode = 1;
  }
} finally {
  await browser?.close().catch(() => {});
  server?.close();
}
process.exit(process.exitCode || exitCode);
