import { createHash } from 'node:crypto';
import { getSecret } from 'astro:env/server';
import type { ContactInput } from '@/lib/contact';
import { getPool } from './db';

/** How many messages one IP address may send in the window below. */
const RATE_LIMIT = { max: 3, minutes: 10 };

const hashIp = (ip: string) =>
  createHash('sha256')
    .update(`${getSecret('IP_HASH_SALT') ?? ''}:${ip}`)
    .digest('hex');

export type SaveResult = 'saved' | 'rate-limited' | 'unavailable';

/** Stores a checked contact message. Without a database it is only logged, and only in development. */
export async function saveContactMessage(input: ContactInput, ip: string | undefined): Promise<SaveResult> {
  if (!getSecret('DATABASE_URL')) {
    if (import.meta.env.DEV) {
      console.info('[contact] No DATABASE_URL, message not stored:', input);
      return 'saved';
    }
    console.error('[contact] DATABASE_URL is not set; message lost.');
    return 'unavailable';
  }

  const ipHash = ip ? hashIp(ip) : null;
  try {
    if (ipHash) {
      const { rows } = await getPool().query<{ n: number }>(
        `select count(*)::int as n from contact_messages
          where ip_hash = $1 and created_at > now() - make_interval(mins => $2)`,
        [ipHash, RATE_LIMIT.minutes],
      );
      if (rows[0].n >= RATE_LIMIT.max) return 'rate-limited';
    }
    await getPool().query('insert into contact_messages (name, email, message, ip_hash) values ($1, $2, $3, $4)', [
      input.name,
      input.email,
      input.message,
      ipHash,
    ]);
    return 'saved';
  } catch (err) {
    console.error('[contact] Could not save message:', err);
    return 'unavailable';
  }
}
