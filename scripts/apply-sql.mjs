// Applies a SQL file (statements separated by ";") to DATABASE_URL. Used once per demo database:
// `node scripts/apply-sql.mjs deploy/demo-grants.sql` as the OWNER role. Never prints the URL.
import { readFile } from 'node:fs/promises';
import { Pool } from '@neondatabase/serverless';

const [file] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!file || !url) {
  console.error('usage: DATABASE_URL=<owner url> node scripts/apply-sql.mjs <file.sql>');
  process.exit(1);
}
const statements = (await readFile(file, 'utf8'))
  .split(';')
  .map((s) => s.trim())
  .filter((s) => s && !s.split('\n').every((l) => l.trim().startsWith('--')));
const pool = new Pool({ connectionString: url });
try {
  for (const statement of statements) await pool.query(statement);
  console.log(`applied ${statements.length} statements from ${file}`);
} finally {
  await pool.end();
}
