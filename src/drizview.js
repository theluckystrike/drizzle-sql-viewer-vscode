'use strict';
// Offline static parser and analyzer for drizzle.config.{ts,js}, _journal.json, and *.migration.sql.
// Zero DB connections, zero Drizzle Kit CLI execution, zero eval, zero network calls.

function lineAt(text, pos) {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function unquote(s) {
  const t = String(s || '').trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")) || (t.startsWith('`') && t.endsWith('`'))) {
    return t.slice(1, -1);
  }
  return t;
}

function formatEpochMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return String(ms || '-');
  try {
    return new Date(n).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
  } catch (e) {
    return String(ms);
  }
}

function stripJsComments(src) {
  let out = '';
  let i = 0;
  let inStr = null;
  while (i < src.length) {
    const ch = src[i];
    const nx = src[i + 1];
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) { out += src[i + 1]; i += 2; continue; }
      if (ch === inStr) inStr = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; out += ch; i += 1; continue; }
    if (ch === '/' && nx === '/') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i += 1; }
      continue;
    }
    if (ch === '/' && nx === '*') {
      out += '  ';
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < src.length) { out += '  '; i += 2; }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function parseDrizzleConfig(raw, fileName) {
  const clean = stripJsComments(raw);
  const configEntries = [];
  const findings = [];
  const meta = {
    format: fileName.endsWith('.ts') ? 'drizzle.config.ts' : 'drizzle.config.js',
    dialect: 'unknown',
    schema: '-',
    out: './drizzle',
    driver: '-',
  };

  const keys = ['dialect', 'schema', 'out', 'driver', 'casing', 'verbose', 'strict', 'breakpoints', 'tablesFilter'];
  for (const k of keys) {
    const re = new RegExp(`(?:^|[\\s,{;])${k}\\s*:\\s*([^,\\n}]+)`, 'm');
    const m = re.exec(clean);
    if (m) {
      const val = unquote(m[1].trim());
      const line = lineAt(clean, m.index);
      if (k === 'dialect') meta.dialect = val;
      if (k === 'schema') meta.schema = val;
      if (k === 'out') meta.out = val;
      if (k === 'driver') meta.driver = val;
      configEntries.push({ key: k, value: val, line, section: 'Config', raw: `${k}: ${m[1].trim()}` });
    }
  }

  // Inspect dbCredentials block for url/host/user/password/authToken/connectionString
  const credRe = /dbCredentials\s*:\s*\{([\s\S]*?)\}/m;
  const cm = credRe.exec(clean);
  if (cm) {
    const body = cm[1];
    const baseOffset = cm.index + cm[0].indexOf('{') + 1;
    const fieldRe = /(?:^|[\s,{;])(url|connectionString|host|port|user|password|database|authToken|token)\s*:\s*([^,\n}]+)/gm;
    let fm;
    while ((fm = fieldRe.exec(body)) !== null) {
      const field = fm[1];
      const expr = fm[2].trim();
      const line = lineAt(clean, baseOffset + fm.index);
      const usesEnv = /process\.env|import\.meta\.env|Deno\.env|Bun\.env/i.test(expr);
      const literal = unquote(expr);
      const isConnStr = /^(?:postgres(?:ql)?|mysql|mariadb|libsql|sqlite|file|turso|mssql):\/\//i.test(literal);
      const isHardcodedSecret = !usesEnv && (isConnStr || ((field === 'password' || field === 'authToken' || field === 'token') && /^['"`][^'"`]{4,}['"`]$/.test(expr)));

      configEntries.push({
        key: `dbCredentials.${field}`,
        value: isHardcodedSecret ? '[HARDCODED LITERAL]' : expr,
        line,
        section: 'dbCredentials',
        raw: `${field}: ${expr}`,
      });

      if (isHardcodedSecret) {
        findings.push({
          severity: 'error',
          category: 'secrets',
          rule: 'hardcoded-db-credentials',
          line,
          target: `dbCredentials.${field}`,
          message: `Hardcoded database credential in dbCredentials.${field}. Use process.env instead of committing connection strings or passwords.`,
        });
      }
    }
  }

  // Also scan any top-level hardcoded DB URI strings anywhere in the config
  const uriRe = /['"`]((?:postgres(?:ql)?|mysql|mariadb|libsql):\/\/[^'"`\s]+)['"`]/gi;
  let um;
  while ((um = uriRe.exec(clean)) !== null) {
    const line = lineAt(clean, um.index);
    if (!findings.some((f) => f.rule === 'hardcoded-db-credentials' && f.line === line)) {
      findings.push({
        severity: 'error',
        category: 'secrets',
        rule: 'hardcoded-db-credentials',
        line,
        target: 'connection-uri',
        message: 'Hardcoded database connection URI found in Drizzle config. Read it from process.env instead.',
      });
    }
  }

  return { meta, configEntries, journalEntries: [], statements: [], findings };
}

function parseJournalJson(raw) {
  const findings = [];
  const journalEntries = [];
  const configEntries = [];
  const meta = {
    format: '_journal.json',
    dialect: 'unknown',
    schema: '-',
    out: '-',
    version: '-',
  };

  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new Error(`Invalid _journal.json: ${e.message}`);
  }

  if (data.version) {
    meta.version = String(data.version);
    configEntries.push({ key: 'version', value: meta.version, line: 1, section: 'Journal Meta', raw: `"version": ${JSON.stringify(data.version)}` });
  }
  if (data.dialect) {
    meta.dialect = String(data.dialect);
    configEntries.push({ key: 'dialect', value: meta.dialect, line: 1, section: 'Journal Meta', raw: `"dialect": ${JSON.stringify(data.dialect)}` });
  }

  const entries = Array.isArray(data.entries) ? data.entries : [];
  const seenIdx = new Set();
  const seenTags = new Set();
  let prevWhen = -1;

  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i] || {};
    const tag = String(e.tag || '');
    const idxVal = e.idx != null ? Number(e.idx) : i;
    const whenVal = Number(e.when) || 0;
    const bp = Boolean(e.breakpoints);
    const pos = tag ? raw.indexOf(tag) : -1;
    const line = pos >= 0 ? lineAt(raw, pos) : 1;

    journalEntries.push({
      idx: idxVal,
      version: String(e.version || meta.version || ''),
      when: whenVal,
      whenIso: formatEpochMs(whenVal),
      tag,
      breakpoints: bp,
      line,
      raw: JSON.stringify(e),
    });

    if (seenIdx.has(idxVal)) {
      findings.push({
        severity: 'error',
        category: 'journal',
        rule: 'duplicate-journal-idx',
        line,
        target: tag || String(idxVal),
        message: `Duplicate journal idx ${idxVal} detected. Migration ordering may break during replay.`,
      });
    }
    seenIdx.add(idxVal);

    if (tag && seenTags.has(tag)) {
      findings.push({
        severity: 'error',
        category: 'journal',
        rule: 'duplicate-journal-tag',
        line,
        target: tag,
        message: `Duplicate migration tag "${tag}" in _journal.json.`,
      });
    }
    if (tag) seenTags.add(tag);

    if (prevWhen > 0 && whenVal > 0 && whenVal < prevWhen) {
      findings.push({
        severity: 'warning',
        category: 'journal',
        rule: 'journal-non-monotonic',
        line,
        target: tag || String(idxVal),
        message: `Migration "${tag}" timestamp (${whenVal}) is earlier than the previous entry (${prevWhen}).`,
      });
    }
    if (whenVal > 0) prevWhen = whenVal;
  }

  return { meta, configEntries, journalEntries, statements: [], findings };
}

function classifySqlStatement(sql) {
  const s = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  const upper = s.replace(/\s+/g, ' ').toUpperCase();
  if (/^CREATE\s+TABLE\b/.test(upper)) return { op: 'CREATE TABLE', target: (s.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"[\w.]+)/i) || ['', 'table'])[1] };
  if (/^DROP\s+TABLE\b/.test(upper)) return { op: 'DROP TABLE', target: (s.match(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([`"[\w.]+)/i) || ['', 'table'])[1] };
  if (/^TRUNCATE\b/.test(upper)) return { op: 'TRUNCATE', target: (s.match(/TRUNCATE\s+(?:TABLE\s+)?([`"[\w.]+)/i) || ['', 'table'])[1] };
  if (/^ALTER\s+TABLE\b/.test(upper)) {
    const tbl = (s.match(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([`"[\w.]+)/i) || ['', 'table'])[1];
    if (/\bDROP\s+COLUMN\b/i.test(upper)) return { op: 'DROP COLUMN', target: tbl };
    if (/\bADD\s+(?:COLUMN\s+)?/i.test(upper)) return { op: 'ALTER ADD COLUMN', target: tbl };
    return { op: 'ALTER TABLE', target: tbl };
  }
  if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/.test(upper)) return { op: 'CREATE INDEX', target: (s.match(/INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([`"[\w.]+)/i) || ['', 'index'])[1] };
  if (/^DROP\s+INDEX\b/.test(upper)) return { op: 'DROP INDEX', target: (s.match(/DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?([`"[\w.]+)/i) || ['', 'index'])[1] };
  if (/^INSERT\b/.test(upper)) return { op: 'INSERT', target: (s.match(/INTO\s+([`"[\w.]+)/i) || ['', 'table'])[1] };
  if (/^UPDATE\b/.test(upper)) return { op: 'UPDATE', target: (s.match(/UPDATE\s+([`"[\w.]+)/i) || ['', 'table'])[1] };
  if (/^DELETE\b/.test(upper)) return { op: 'DELETE', target: (s.match(/FROM\s+([`"[\w.]+)/i) || ['', 'table'])[1] };
  const firstWord = (upper.split(/\s+/)[0] || 'SQL').slice(0, 24);
  return { op: firstWord, target: '-' };
}

function parseMigrationSql(raw, fileName) {
  const statements = [];
  const findings = [];
  const meta = {
    format: 'migration.sql',
    dialect: /SERIAL|TIMESTAMPTZ|JSONB|CONCURRENTLY/i.test(raw) ? 'postgresql' : (/AUTO_INCREMENT|ENGINE=InnoDB/i.test(raw) ? 'mysql' : 'sql'),
    schema: fileName,
    out: '-',
  };

  // Split by Drizzle statement-breakpoint or semicolons outside quotes
  const parts = [];
  let start = 0;
  let inStr = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inStr) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"') { inStr = ch; continue; }
    if (ch === ';') {
      const seg = raw.slice(start, i + 1);
      if (seg.replace(/--[^\n]*/g, '').trim()) {
        parts.push({ sql: seg.trim(), offset: start });
      }
      start = i + 1;
    }
  }
  const rem = raw.slice(start);
  if (rem.replace(/--[^\n]*/g, '').trim()) {
    parts.push({ sql: rem.trim(), offset: start });
  }

  for (let i = 0; i < parts.length; i += 1) {
    const seg = parts[i];
    const cleanSql = seg.sql.replace(/^\s*-->\s*statement-breakpoint\s*/gm, '').trim();
    if (!cleanSql) continue;
    const line = lineAt(raw, seg.offset + seg.sql.indexOf(cleanSql));
    const { op, target } = classifySqlStatement(cleanSql);
    const oneLine = cleanSql.replace(/\s+/g, ' ').slice(0, 140);

    statements.push({
      seq: statements.length + 1,
      op,
      target,
      summary: oneLine,
      line,
      raw: cleanSql,
    });

    const upper = cleanSql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').toUpperCase();

    // 1. Destructive DROP TABLE / DROP COLUMN / TRUNCATE
    if (/\bDROP\s+TABLE\b/.test(upper)) {
      findings.push({
        severity: 'error',
        category: 'data-loss',
        rule: 'destructive-drop-table',
        line,
        target,
        message: `DROP TABLE on ${target} permanently deletes table data. Verify backups or use a phased deprecation migration.`,
      });
      if (!/\bDROP\s+TABLE\s+IF\s+EXISTS\b/.test(upper)) {
        findings.push({
          severity: 'warning',
          category: 'idempotency',
          rule: 'missing-if-exists',
          line,
          target,
          message: `DROP TABLE ${target} is missing IF EXISTS and will fail if the table was already removed.`,
        });
      }
    }

    if (/\bDROP\s+COLUMN\b/.test(upper)) {
      findings.push({
        severity: 'error',
        category: 'data-loss',
        rule: 'destructive-drop-column',
        line,
        target,
        message: `ALTER TABLE ${target} DROP COLUMN permanently removes column data and can break running application instances during rolling deploys.`,
      });
      if (!/\bDROP\s+COLUMN\s+IF\s+EXISTS\b/.test(upper)) {
        findings.push({
          severity: 'warning',
          category: 'idempotency',
          rule: 'missing-if-exists',
          line,
          target,
          message: `DROP COLUMN on ${target} is missing IF EXISTS.`,
        });
      }
    }

    if (/\bTRUNCATE\b/.test(upper)) {
      findings.push({
        severity: 'error',
        category: 'data-loss',
        rule: 'destructive-truncate',
        line,
        target,
        message: `TRUNCATE on ${target} wipes all rows immediately and acquires an exclusive lock.`,
      });
    }

    if (/\bDROP\s+INDEX\b/.test(upper) && !/\bIF\s+EXISTS\b/.test(upper)) {
      findings.push({
        severity: 'warning',
        category: 'idempotency',
        rule: 'missing-if-exists',
        line,
        target,
        message: `DROP INDEX ${target} is missing IF EXISTS.`,
      });
    }

    // 2. ALTER TABLE ... ADD COLUMN ... NOT NULL without DEFAULT
    if (/\bALTER\s+TABLE\b/.test(upper) && /\bADD\s+(?:COLUMN\s+)?/.test(upper) && /\bNOT\s+NULL\b/.test(upper) && !/\bDEFAULT\b/.test(upper)) {
      findings.push({
        severity: 'error',
        category: 'zero-downtime',
        rule: 'not-null-without-default',
        line,
        target,
        message: `ALTER TABLE ${target} adds a NOT NULL column without a DEFAULT value. This fails on non-empty tables or locks the table during backfill.`,
      });
    }
  }

  return { meta, configEntries: [], journalEntries: [], statements, findings };
}

function parseDrizzleFile(bufOrStr, fileName = 'drizzle.config.ts') {
  const raw = Buffer.isBuffer(bufOrStr) ? bufOrStr.toString('utf8') : String(bufOrStr || '');
  const totalLines = raw ? raw.split(/\r?\n/).length : 0;
  const lower = String(fileName || '').toLowerCase();

  let core;
  if (lower.endsWith('.json')) {
    core = parseJournalJson(raw);
  } else if (lower.endsWith('.sql')) {
    core = parseMigrationSql(raw, fileName);
  } else {
    core = parseDrizzleConfig(raw, fileName);
  }

  const { meta, configEntries, journalEntries, statements, findings } = core;

  // Build unified explorer rows
  const rows = [];
  let idx = 0;
  const pushRow = (r) => {
    idx += 1;
    const rowFindings = findings.filter((f) => f.line === r.line && (f.target === r.name || f.target === r.target || r.kind === 'sql'));
    const errorCount = rowFindings.filter((f) => f.severity === 'error').length;
    const warningCount = rowFindings.filter((f) => f.severity === 'warning').length;
    rows.push({
      index: idx,
      line: r.line || 1,
      name: r.name,
      kind: r.kind,
      section: r.section,
      signature: r.signature,
      badge: r.badge || '',
      risk: errorCount ? `${errorCount} error${errorCount > 1 ? 's' : ''}` : (warningCount ? `${warningCount} warning${warningCount > 1 ? 's' : ''}` : 'ok'),
      errorCount,
      warningCount,
      raw: r.raw || '',
      findings: rowFindings,
      attrs: r.attrs || [],
    });
  };

  for (const c of configEntries) {
    pushRow({
      line: c.line,
      name: c.key,
      target: c.key,
      kind: 'config',
      section: c.section,
      signature: c.value,
      badge: c.section === 'dbCredentials' ? 'creds' : 'config',
      raw: c.raw,
      attrs: [
        { key: 'Key', value: c.key },
        { key: 'Value', value: c.value },
        { key: 'Section', value: c.section },
      ],
    });
  }

  for (const j of journalEntries) {
    pushRow({
      line: j.line,
      name: j.tag || `#${j.idx}`,
      target: j.tag || String(j.idx),
      kind: 'journal',
      section: `idx ${j.idx}`,
      signature: `${j.whenIso} · breakpoints: ${j.breakpoints}`,
      badge: `#${j.idx}`,
      raw: j.raw,
      attrs: [
        { key: 'idx', value: String(j.idx) },
        { key: 'tag', value: j.tag },
        { key: 'when', value: `${j.when} (${j.whenIso})` },
        { key: 'breakpoints', value: String(j.breakpoints) },
        { key: 'version', value: j.version || '-' },
      ],
    });
  }

  for (const st of statements) {
    pushRow({
      line: st.line,
      name: `${st.op} ${st.target}`,
      target: st.target,
      kind: 'sql',
      section: `Stmt #${st.seq}`,
      signature: st.summary,
      badge: st.op,
      raw: st.raw,
      attrs: [
        { key: 'Statement #', value: String(st.seq) },
        { key: 'Operation', value: st.op },
        { key: 'Target', value: st.target },
        { key: 'Line', value: String(st.line) },
      ],
    });
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    meta,
    totalLines,
    configEntries,
    journalEntries,
    statements,
    findings,
    rows,
    stats: {
      rowCount: rows.length,
      configCount: configEntries.length,
      journalCount: journalEntries.length,
      statementCount: statements.length,
      findingErrors,
      findingWarnings,
    },
  };
}

function buildAuditMarkdown(entries) {
  const lines = [
    '# Drizzle Zero-Downtime Migration and Secret-Hygiene Audit',
    '',
    `Audited ${entries.length} file${entries.length === 1 ? '' : 's'} offline (zero database or Drizzle Kit CLI calls).`,
    '',
  ];
  for (const e of entries) {
    const p = e.parsed;
    const s = p.stats;
    lines.push(`## ${e.fileName}`);
    lines.push('');
    lines.push(`- Format: ${p.meta.format} | Dialect: \`${p.meta.dialect}\` | Schema: \`${p.meta.schema}\` | Out: \`${p.meta.out}\``);
    lines.push(`- Config keys: ${s.configCount} | Journal entries: ${s.journalCount} | SQL statements: ${s.statementCount}`);
    lines.push(`- Findings: ${s.findingErrors} error(s), ${s.findingWarnings} warning(s)`);
    lines.push('');
    if (p.findings.length) {
      lines.push('| Severity | Category | Rule | Line | Target | Detail |');
      lines.push('| --- | --- | --- | ---: | --- | --- |');
      for (const f of p.findings) {
        lines.push(`| ${f.severity.toUpperCase()} | ${f.category} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message} |`);
      }
    } else {
      lines.push('No migration safety or secret-hygiene findings.');
    }
    lines.push('');
  }
  return lines.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const lines = [
    `# Drizzle Config & Migration Diff: ${leftName} vs ${rightName}`,
    '',
    '## Summary',
    '',
    '| Metric | Left | Right |',
    '| --- | ---: | ---: |',
    `| Dialect | ${left.meta.dialect} | ${right.meta.dialect} |`,
    `| Config Keys | ${left.stats.configCount} | ${right.stats.configCount} |`,
    `| Journal Entries | ${left.stats.journalCount} | ${right.stats.journalCount} |`,
    `| SQL Statements | ${left.stats.statementCount} | ${right.stats.statementCount} |`,
    `| Findings | ${left.findings.length} | ${right.findings.length} |`,
    '',
  ];

  const diffMap = (title, lArr, rArr, keyFn, valFn) => {
    const lMap = new Map(lArr.map((x) => [keyFn(x), valFn(x)]));
    const rMap = new Map(rArr.map((x) => [keyFn(x), valFn(x)]));
    const keys = [...new Set([...lMap.keys(), ...rMap.keys()])].sort();
    const changes = [];
    for (const k of keys) {
      const lv = lMap.get(k);
      const rv = rMap.get(k);
      if (lv === undefined) changes.push(`| Added | \`${k}\` | - | \`${rv}\` |`);
      else if (rv === undefined) changes.push(`| Removed | \`${k}\` | \`${lv}\` | - |`);
      else if (lv !== rv) changes.push(`| Changed | \`${k}\` | \`${lv}\` | \`${rv}\` |`);
    }
    lines.push(`## ${title}`);
    lines.push('');
    if (changes.length) {
      lines.push('| Change | Key | Left | Right |');
      lines.push('| --- | --- | --- | --- |');
      lines.push(...changes);
    } else {
      lines.push('No differences.');
    }
    lines.push('');
  };

  diffMap('Config Changes', left.configEntries, right.configEntries, (x) => x.key, (x) => x.value);
  diffMap('Journal Tag Changes', left.journalEntries, right.journalEntries, (x) => x.tag || String(x.idx), (x) => x.whenIso);
  diffMap('SQL Statement Changes', left.statements, right.statements, (x) => `${x.seq}:${x.op}:${x.target}`, (x) => x.summary);

  return lines.join('\n');
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildMigrationLogCsv(parsed) {
  const lines = ['Category,Section,Name,Detail,Status,Line'];
  for (const r of parsed.rows) {
    lines.push([csvCell(r.kind), csvCell(r.section), csvCell(r.name), csvCell(r.signature), csvCell(r.risk), r.line].join(','));
  }
  return lines.join('\n') + '\n';
}

function buildMigrationLogMarkdown(parsed, fileName) {
  const lines = [
    `# Drizzle Migration Timeline and Risk Report: ${fileName}`,
    '',
    `- Format: ${parsed.meta.format} | Dialect: \`${parsed.meta.dialect}\``,
    '',
    '## Journal Timeline',
    '',
    '| idx | tag | when (UTC) | breakpoints | Line |',
    '| ---: | --- | --- | --- | ---: |',
    ...(parsed.journalEntries.length
      ? parsed.journalEntries.map((j) => `| ${j.idx} | \`${j.tag}\` | ${j.whenIso} | ${j.breakpoints} | ${j.line} |`)
      : ['| - | (none) | - | - | - |']),
    '',
    '## SQL Statements',
    '',
    '| # | Operation | Target | Line | Summary |',
    '| ---: | --- | --- | ---: | --- |',
    ...(parsed.statements.length
      ? parsed.statements.map((s) => `| ${s.seq} | ${s.op} | \`${s.target}\` | ${s.line} | \`${s.summary.replace(/\|/g, '\\|')}\` |`)
      : ['| - | (none) | - | - | - |']),
    '',
    '## Safety Findings',
    '',
    '| Severity | Rule | Line | Target | Detail |',
    '| --- | --- | ---: | --- | --- |',
    ...(parsed.findings.length
      ? parsed.findings.map((f) => `| ${f.severity.toUpperCase()} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message} |`)
      : ['| - | (none) | - | - | No safety findings. |']),
    '',
  ];
  return lines.join('\n');
}

module.exports = {
  parseDrizzleFile,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildMigrationLogCsv,
  buildMigrationLogMarkdown,
};
