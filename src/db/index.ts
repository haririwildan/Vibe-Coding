import { sql } from 'drizzle-orm';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import mysql, { type Pool } from 'mysql2/promise';
import * as schema from './schema';

let poolInstance: Pool | null = null;
let dbInstance: MySql2Database<typeof schema> | null = null;

/**
 * Returns the shared MySQL connection pool, initializing it on first use.
 */
export function getPool(): Pool {
  if (poolInstance) {
    return poolInstance;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is not set');
  }

  poolInstance = mysql.createPool({ uri: databaseUrl });
  return poolInstance;
}

/**
 * Returns the Drizzle ORM instance bound to the MySQL pool and schema.
 */
export function getDb(): MySql2Database<typeof schema> {
  if (dbInstance) {
    return dbInstance;
  }

  dbInstance = drizzle(getPool(), { schema, mode: 'default' });
  return dbInstance;
}

/**
 * Checks MySQL connectivity by executing a lightweight SELECT 1 query.
 */
export async function checkDatabaseConnection(): Promise<{
  connected: boolean;
  error?: string;
}> {
  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    return { connected: true };
  } catch (error) {
    return {
      connected: false,
      error: error instanceof Error ? error.message : 'Unknown database error',
    };
  }
}
