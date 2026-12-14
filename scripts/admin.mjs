// Manages who can open /admin.
// Usage: npm run admin -- add someone@example.com
//        npm run admin -- remove someone@example.com
//        npm run admin -- list
import pg from 'pg';

const [command, rawEmail] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (add it to .env).');
  process.exit(1);
}
if (!['add', 'remove', 'list'].includes(command) || (command !== 'list' && !email?.includes('@'))) {
  console.error('Usage: npm run admin -- add|remove <email>   or   npm run admin -- list');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  if (command === 'add') {
    await client.query('insert into admins (email) values ($1) on conflict do nothing', [email]);
    console.log(`${email} is an admin. They must log in with this email (confirmed) to open /admin.`);
  } else if (command === 'remove') {
    const { rowCount } = await client.query('delete from admins where email = $1', [email]);
    console.log(rowCount ? `${email} is no longer an admin.` : `${email} was not an admin.`);
  } else {
    const { rows } = await client.query('select email from admins order by email');
    console.log(rows.length ? rows.map((r) => r.email).join('\n') : 'No admins yet.');
  }
} catch (err) {
  if (err.code === '42P01') console.error('The admins table does not exist yet. Run: npm run db:migrate');
  else throw err;
  process.exitCode = 1;
} finally {
  await client.end();
}
