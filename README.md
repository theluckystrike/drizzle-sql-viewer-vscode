# Drizzle & Migration Inspector for VS Code

Inspect `drizzle.config.ts`, `drizzle.config.js`, `_journal.json` and `*.migration.sql` files in VS Code without connecting to a database, running Drizzle Kit CLI, or calling any cloud service. Migration files and Drizzle configs often hide destructive `DROP TABLE`, `DROP COLUMN` or `TRUNCATE` statements, `ALTER TABLE ... ADD COLUMN ... NOT NULL` changes without a `DEFAULT`, missing `IF EXISTS` guards, or hardcoded database connection strings instead of `process.env`. This extension parses configs, migration journals and SQL statements locally in plain JavaScript with zero network calls.

![Drizzle & Migration Inspector showing dialect, schema, out directory, migration journal timeline, SQL statements and static migration safety findings](images/screenshot.png)

## What it opens

- `drizzle.config.ts` and `drizzle.config.js` files (parsed statically without executing code).
- `_journal.json` migration journal files (`idx`, `tag`, `when`, `breakpoints`).
- `*.migration.sql` SQL migration files (split by statement and `--> statement-breakpoint`).
- Nothing to install, no database connection or Drizzle Kit CLI invoked, no cloud or network calls.

## The free part

- Summary bar: shows file format, SQL dialect, schema path, output directory, line count, and counts for config keys, journal entries, SQL statements and findings.
- Structured explorer: searchable, filterable table covering Drizzle config settings, migration journal timeline entries, SQL DDL statements and credentials checks.
- Dedicated tabs for Config & Journal Timeline, SQL Statements, and Static Findings.
- Static migration safety findings: flags `DROP TABLE`, `DROP COLUMN` and `TRUNCATE` data-loss risks, `ALTER TABLE ... ADD COLUMN ... NOT NULL` without `DEFAULT`, missing `IF EXISTS`, and hardcoded database connection strings instead of `process.env`.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown zero-downtime migration and secret-hygiene audit for one file or a folder, compare two Drizzle configs, journals or migration SQL files in Markdown, or export Markdown and CSV migration timelines and risk reports locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading raw `_journal.json` timestamps, long `drizzle.config.ts` files, or multi-statement SQL migrations in plain text makes it easy to overlook a `NOT NULL` column without a default, a missing `IF EXISTS`, or a committed database URL. A local inspector puts the config table, journal timeline, SQL statements and safety findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-drizzle-sql-viewer/](https://vscode.zovo.one/extensions/zovo-drizzle-sql-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
