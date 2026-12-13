import { pool, q } from './db.js';

const email = process.argv[2];
if (!email) {
  console.log('Использование: npm run make-admin -- email@example.com');
} else {
  const rows = await q('UPDATE users SET is_admin = true WHERE email = $1 RETURNING username', [email]);
  console.log(rows.length ? `@${rows[0].username} теперь администратор` : 'Пользователь не найден. Сначала зарегистрируйтесь');
}
await pool.end();
