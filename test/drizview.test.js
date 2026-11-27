'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseDrizzleFile,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildMigrationLogMarkdown,
  buildMigrationLogCsv,
} = require('../src/drizview');
const { DrizzleViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const configSample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'drizzle.config.ts'), 'utf8');
const journalSample = fs.readFileSync(path.join(__dirname, '..', 'samples', '_journal.json'), 'utf8');
const sqlSample = fs.readFileSync(path.join(__dirname, '..', 'samples', '0002_users.migration.sql'), 'utf8');
const cleanConfigSample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean.drizzle.config.ts'), 'utf8');

test('parseDrizzleFile parses drizzle.config.ts and flags hardcoded DB URL', () => {
  const p = parseDrizzleFile(configSample, 'drizzle.config.ts');
  assert.equal(p.meta.format, 'drizzle.config.ts');
  assert.equal(p.meta.dialect, 'postgresql');
  assert.equal(p.meta.schema, './src/db/schema.ts');
  assert.equal(p.meta.out, './drizzle/migrations');
  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('hardcoded-db-credentials'));
});

test('parseDrizzleFile parses _journal.json migration timeline with zero findings', () => {
  const p = parseDrizzleFile(journalSample, '_journal.json');
  assert.equal(p.meta.format, '_journal.json');
  assert.equal(p.meta.dialect, 'postgresql');
  assert.equal(p.journalEntries.length, 3);
  assert.equal(p.journalEntries[0].tag, '0000_init_users');
  assert.equal(p.journalEntries[2].idx, 2);
  assert.equal(p.findings.length, 0);
});

test('parseDrizzleFile parses *.migration.sql and flags DROP TABLE, DROP COLUMN, TRUNCATE, NOT NULL without DEFAULT and missing IF EXISTS', () => {
  const p = parseDrizzleFile(sqlSample, '0002_users.migration.sql');
  assert.equal(p.meta.format, 'migration.sql');
  assert.equal(p.statements.length, 5);
  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('not-null-without-default'));
  assert.ok(rules.has('destructive-drop-table'));
  assert.ok(rules.has('destructive-drop-column'));
  assert.ok(rules.has('destructive-truncate'));
  assert.ok(rules.has('missing-if-exists'));
});

test('clean.drizzle.config.ts using process.env.DATABASE_URL produces zero findings', () => {
  const p = parseDrizzleFile(cleanConfigSample, 'clean.drizzle.config.ts');
  assert.equal(p.findings.length, 0);
  assert.equal(p.stats.findingErrors, 0);
});

test('DrizzleViewModel filters by kind, findings and text', () => {
  const p = parseDrizzleFile(sqlSample, '0002_users.migration.sql');
  const vm = new DrizzleViewModel(p, '0002_users.migration.sql', sqlSample.length);
  assert.equal(vm.totalCount(), 5);
  assert.equal(vm.setFilter({ kind: 'sql' }), 5);
  assert.ok(vm.setFilter({ kind: 'findings' }) >= 4);
  assert.ok(vm.setFilter({ text: 'legacy_sessions' }) >= 1);
  const d = vm.detail(1);
  assert.ok(d && d.name && Array.isArray(d.attrs));
});

test('audit, diff, and migration log Markdown/CSV builders produce valid output', () => {
  const left = parseDrizzleFile(configSample, 'drizzle.config.ts');
  const right = parseDrizzleFile(cleanConfigSample, 'clean.drizzle.config.ts');
  const sqlParsed = parseDrizzleFile(sqlSample, '0002_users.migration.sql');

  const audit = buildAuditMarkdown([
    { fileName: 'drizzle.config.ts', parsed: left },
    { fileName: '0002_users.migration.sql', parsed: sqlParsed },
  ]);
  assert.ok(audit.includes('# Drizzle Zero-Downtime Migration and Secret-Hygiene Audit'));
  assert.ok(audit.includes('hardcoded-db-credentials'));
  assert.ok(audit.includes('not-null-without-default'));

  const diff = buildDiffMarkdown('drizzle.config.ts', left, 'clean.drizzle.config.ts', right);
  assert.ok(diff.includes('Config Changes'));
  assert.ok(diff.includes('dbCredentials.url'));

  const md = buildMigrationLogMarkdown(sqlParsed, '0002_users.migration.sql');
  assert.ok(md.includes('## SQL Statements'));
  assert.ok(md.includes('legacy_sessions'));

  const csv = buildMigrationLogCsv(sqlParsed);
  assert.ok(csv.startsWith('Category,Section,Name,Detail,Status,Line\n'));
  assert.ok(csv.includes('DROP TABLE'));
});

test('editorHtml enforces strict CSP with nonce', () => {
  const c = csp('vscode-webview:', 'abc123');
  assert.ok(c.includes("default-src 'none'"));
  assert.ok(c.includes("script-src 'nonce-abc123'"));
  const html = editorHtml({ cspSource: 'vscode-webview:', script: 'v.js', styleUri: 'v.css', title: 'drizzle.config.ts', nonce: 'abc123' });
  assert.ok(html.includes('nonce="abc123"'));
  assert.ok(html.includes('zovoDrizview.getPro'));
});
