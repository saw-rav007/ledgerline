import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { drizzle as drizzlePGlite } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from './schema';

const dbState = globalThis as typeof globalThis & {
  ledgerlinePGlite?: ReturnType<typeof initializePGlite>;
};
let neonDb: ReturnType<typeof drizzleNeon<typeof schema>> | undefined;

async function initializePGlite(client: PGlite) {
  await client.waitReady;
  const db = drizzlePGlite(client, { schema });
  const migrationsFolder = path.join(process.cwd(), 'drizzle');

  try {
    try {
      await access(path.join(migrationsFolder, 'meta', '_journal.json'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return db;
      throw error;
    }

    await migrate(db, { migrationsFolder });
    return db;
  } catch (error) {
    await client.close();
    throw error;
  }
}

async function initializePersistentPGlite() {
  const dataDir = process.env.PGLITE_DIR ?? '.data/pglite';
  // The data directory comes from deployment configuration.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  await mkdir(dataDir, { recursive: true });
  return initializePGlite(new PGlite(dataDir));
}

export async function getDb() {
  const connectionString = process.env.DATABASE_URL;

  if (connectionString) {
    neonDb ??= drizzleNeon(new Pool({ connectionString }), { schema });
    return neonDb;
  }

  dbState.ledgerlinePGlite ??= initializePersistentPGlite().catch((error: unknown) => {
    delete dbState.ledgerlinePGlite;
    throw error;
  });

  return dbState.ledgerlinePGlite;
}

export async function createTestDb() {
  return initializePGlite(new PGlite());
}
