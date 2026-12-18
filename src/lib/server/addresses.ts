// Delivery addresses in the database. Every query is limited to the given user's rows: the address id
// alone is never enough, so one customer can't read or change another's address.
import type { AddressValues } from '@/lib/addresses';
import { MAX_ADDRESSES } from '@/lib/addresses';
import { getPool } from './db';

export interface Address extends AddressValues {
  id: number;
}

const COLUMNS = `id, full_name as "fullName", line1, line2, city, postal_code as "postalCode", region, country,
  phone, is_default as "isDefault"`;

export async function getAddresses(userId: string): Promise<Address[]> {
  const { rows } = await getPool().query(
    `select ${COLUMNS} from addresses where user_id = $1 order by is_default desc, created_at desc, id desc`,
    [userId],
  );
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

export async function getAddress(userId: string, id: string | number): Promise<Address | null> {
  if (!/^\d{1,15}$/.test(String(id))) return null;
  const { rows } = await getPool().query(`select ${COLUMNS} from addresses where id = $1 and user_id = $2`, [id, userId]);
  return rows[0] ? { ...rows[0], id: Number(rows[0].id) } : null;
}

/**
 * Adds (no id) or updates an address. The customer's first address becomes the default. Returns
 * 'too-many' when the limit is reached and 'not-found' when the id isn't theirs.
 */
export async function saveAddress(userId: string, values: AddressValues, id?: number) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    // Lock this customer's rows so two quick submits can't both pass the limit or both become default.
    const { rows: existing } = await client.query<{ id: string }>(
      'select id from addresses where user_id = $1 for update',
      [userId],
    );
    if (id === undefined && existing.length >= MAX_ADDRESSES) {
      await client.query('rollback');
      return 'too-many' as const;
    }
    if (id !== undefined && !existing.some((r) => Number(r.id) === id)) {
      await client.query('rollback');
      return 'not-found' as const;
    }
    const makeDefault = values.isDefault || existing.length === 0;
    if (makeDefault) await client.query('update addresses set is_default = false where user_id = $1 and is_default', [userId]);

    const params = [
      values.fullName,
      values.line1,
      values.line2,
      values.city,
      values.postalCode,
      values.region,
      values.country,
      values.phone,
      makeDefault,
      userId,
    ];
    let savedId = id;
    if (id === undefined) {
      const { rows } = await client.query<{ id: string }>(
        `insert into addresses (full_name, line1, line2, city, postal_code, region, country, phone, is_default, user_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        params,
      );
      savedId = Number(rows[0].id);
    } else {
      await client.query(
        `update addresses set full_name = $1, line1 = $2, line2 = $3, city = $4, postal_code = $5, region = $6,
           country = $7, phone = $8, is_default = $9, updated_at = now()
         where id = $11 and user_id = $10`,
        [...params, id],
      );
    }
    await client.query('commit');
    return { id: savedId! };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function setDefaultAddress(userId: string, id: number) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const { rowCount } = await client.query('select 1 from addresses where id = $1 and user_id = $2 for update', [id, userId]);
    if (rowCount) {
      await client.query('update addresses set is_default = false where user_id = $1 and is_default', [userId]);
      await client.query('update addresses set is_default = true where id = $1 and user_id = $2', [id, userId]);
    }
    await client.query('commit');
    return Boolean(rowCount);
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Deletes an address. If it was the default, the most recent remaining one becomes the default. */
export async function deleteAddress(userId: string, id: number) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ is_default: boolean }>(
      'delete from addresses where id = $1 and user_id = $2 returning is_default',
      [id, userId],
    );
    if (rows[0]?.is_default) {
      await client.query(
        `update addresses set is_default = true
         where id = (select id from addresses where user_id = $1 order by created_at desc, id desc limit 1)`,
        [userId],
      );
    }
    await client.query('commit');
    return rows.length > 0;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
