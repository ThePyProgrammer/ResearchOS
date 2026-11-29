// Uses the same disposable PostgreSQL engine as run_citation_sql.mjs.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '../data/citation-validation/node_modules/@electric-sql/pglite/dist/index.js'

const db = new PGlite()
try {
  const schema = await readFile(new URL('../migrations/schema.sql', import.meta.url), 'utf8')
  const start = schema.indexOf('CREATE TABLE IF NOT EXISTS github_repos')
  const end = schema.indexOf('ALTER TABLE github_repos DISABLE ROW LEVEL SECURITY;')
  await db.exec(schema.slice(start, end))
  // Simulate the old production index before applying the upgrade.
  await db.exec(`
    DROP INDEX idx_github_repos_library_url;
    DROP INDEX idx_github_repos_unscoped_url;
    CREATE UNIQUE INDEX idx_github_repos_url ON github_repos(url);
  `)
  const insert = (id, library) => db.query(`
    INSERT INTO github_repos(id, title, url, owner, repo_name, library_id, created_at)
    VALUES ($1, 'Test repo', 'https://github.com/owner/repo', 'owner', 'repo', $2, '2026-11-26')
  `, [id, library])
  await insert('original', 'lib_1')
  const migration = await readFile(new URL('../migrations/038_library_scoped_github_urls.sql', import.meta.url), 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  await insert('second-library', 'lib_2')
  await insert('legacy-unscoped', null)
  await assert.rejects(insert('same-library-duplicate', 'lib_1'), error => error.code === '23505')
  await assert.rejects(insert('unscoped-duplicate', null), error => error.code === '23505')
  assert.equal((await db.query('SELECT count(*)::int AS count FROM github_repos')).rows[0].count, 3)
  assert.equal((await db.query("SELECT count(*)::int AS count FROM pg_indexes WHERE indexname = 'idx_github_repos_url'")).rows[0].count, 0)
  console.log('Import SQL checks passed: independent libraries, duplicate protection, legacy rows, and migration replay.')
} finally {
  await db.close()
}
