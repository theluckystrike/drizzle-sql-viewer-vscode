# Changelog

## 0.1.0

- First release: `drizzle.config.ts`, `drizzle.config.js`, `_journal.json` and `*.migration.sql` files in a read-only offline inspector, parsed statically in plain JavaScript with zero database connections, zero Drizzle Kit CLI execution and zero cloud calls.
- Dialect, schema and out-directory config table, migration journal timeline (`idx`, `tag`, `when`, `breakpoints`), SQL statement inspector, and static migration safety findings (`DROP TABLE`/`DROP COLUMN`/`TRUNCATE`, `ADD COLUMN ... NOT NULL` without `DEFAULT`, missing `IF EXISTS`, hardcoded database connection strings).
- Zovo Pro tools with 1 free try each: Markdown zero-downtime migration and secret-hygiene audit, two-file config/journal diff, and Markdown plus CSV migration timeline and risk report export. Get Zovo Pro first shows what Pro includes and the tries left, in an editor tab.
