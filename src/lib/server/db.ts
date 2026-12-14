import pg from 'pg';
import { getSecret } from 'astro:env/server';

let pool: pg.Pool | undefined;

/** One shared connection pool per server process. */
export function getPool() {
  if (!pool) {
    const connectionString = getSecret('DATABASE_URL');
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    pool = new pg.Pool({ connectionString, max: 5 });
  }
  return pool;
}
