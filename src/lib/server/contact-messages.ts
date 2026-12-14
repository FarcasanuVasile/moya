// Contact form messages for the admin (Admin → Messages). Saving them is in ./contact.ts.
import { getPool } from './db';

export type ContactMessage = {
  id: string;
  name: string;
  email: string;
  message: string;
  createdAt: Date;
  readAt: Date | null;
};

/** The newest messages first (at most `limit`). */
export async function getContactMessages(limit = 200): Promise<ContactMessage[]> {
  const { rows } = await getPool().query<ContactMessage>(
    `select id::text, name, email, message, created_at as "createdAt", read_at as "readAt"
       from contact_messages order by created_at desc, id desc limit $1`,
    [limit],
  );
  return rows;
}

/** How many messages haven't been marked as read (shown beside "Messages" in the admin menu). */
export async function countUnreadMessages() {
  const { rows } = await getPool().query<{ n: number }>('select count(*)::int as n from contact_messages where read_at is null');
  return rows[0].n;
}

/** Marks a message as read or unread. False if it doesn't exist. */
export async function setMessageRead(id: string, read: boolean) {
  if (!/^\d{1,18}$/.test(id)) return false;
  const { rowCount } = await getPool().query(
    `update contact_messages set read_at = case when $2 then coalesce(read_at, now()) else null end where id = $1`,
    [id, read],
  );
  return rowCount === 1;
}

/** Deletes a message for good. False if it doesn't exist. */
export async function deleteContactMessage(id: string) {
  if (!/^\d{1,18}$/.test(id)) return false;
  const { rowCount } = await getPool().query('delete from contact_messages where id = $1', [id]);
  return rowCount === 1;
}
