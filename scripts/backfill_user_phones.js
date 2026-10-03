require('dotenv').config();
const { connectDB, getDB } = require('../src/config/db');

async function backfillUserPhones() {
  await connectDB();
  const db = getDB();

  const result = await db.query(`
    select u.id, u.phone, s.parent_id, s.name as student_name, p.phone as parent_phone
    from public.users u
    left join public.students s on s.user_id = u.id
    left join public.users p on p.id = s.parent_id
    where u.phone is null or u.phone = ''
  `);

  const rows = result.rows || [];
  for (const row of rows) {
    const nextPhone = row.parent_phone || row.phone || null;
    if (!nextPhone) continue;

    await db.query(`
      update public.users
      set phone = $1,
          updated_at = now()
      where id = $2
    `, [nextPhone, row.id]);
  }

  console.log(`Backfilled ${rows.length} user records with phone numbers.`);
  process.exit(0);
}

backfillUserPhones().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
