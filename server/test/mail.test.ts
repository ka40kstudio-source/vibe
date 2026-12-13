import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

// Отдельный файл: настройки почты читаются при запуске. Вместо Brevo — локальная заглушка.
const inbox: { to: string; subject: string; text: string }[] = [];
let failMail = false;
const fake = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (failMail || req.headers['api-key'] !== 'test-key') return void res.writeHead(500).end('no');
    const d = JSON.parse(body);
    inbox.push({ to: d.to[0].email, subject: d.subject, text: d.textContent });
    res.writeHead(201).end('{}');
  });
});
await new Promise<void>((done) => fake.listen(0, done));

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://vibe:vibe@localhost:5432/vibe_test';
process.env.RATE_LIMIT = 'off';
process.env.ADMIN_EMAIL = 'root@vibe.test';
process.env.BREVO_API_KEY = 'test-key';
process.env.MAIL_FROM = 'Pulse <noreply@vibe.test>';
process.env.BREVO_API_URL = `http://localhost:${(fake.address() as any).port}`;

const { createApp } = await import('../src/app.js');
const { migrate, pool } = await import('../src/db.js');
let base = '';
let server: import('node:http').Server;

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate();
  server = createApp().listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  fake.closeAllConnections();
  fake.close();
  await pool.end();
});

async function post(url: string, body: object) {
  const res = await fetch(base + url, { method: 'POST', headers: { 'x-vibe': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, cookies: res.headers.getSetCookie(), data: (await res.json()) as any };
}
const lastCode = () => inbox.at(-1)!.text.match(/\d{6}/)![0];
const session = (cookies: string[]) => cookies.some((c) => c.startsWith('sid='));
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

test('регистрация и вход по коду из письма', async () => {
  const account = { email: 'root@vibe.test', password: 'password123', username: 'boss', display_name: 'Boss' };
  const start = await post('/api/auth/register', account);
  assert.equal(start.status, 200);
  assert.ok(start.data.challenge);
  assert.equal(session(start.cookies), false, 'без кода входа нет');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n, 0, 'без кода аккаунта нет');
  assert.equal(inbox.at(-1)!.to, 'root@vibe.test');
  assert.equal((await post('/api/auth/verify', { challenge: start.data.challenge, code: wrong(lastCode()) })).status, 400);
  const done = await post('/api/auth/verify', { challenge: start.data.challenge, code: lastCode() });
  assert.equal(done.status, 200);
  assert.equal(done.data.user.is_admin, true);
  assert.equal(session(done.cookies), true);
  assert.equal((await post('/api/auth/verify', { challenge: start.data.challenge, code: lastCode() })).status, 400, 'код одноразовый');

  const login = await post('/api/auth/login', { login: 'boss', password: 'password123' });
  assert.equal(session(login.cookies), false);
  assert.equal((await post('/api/auth/login', { login: 'boss', password: 'password123' })).status, 429, 'письма не чаще раза в 30 секунд');
  assert.equal((await post('/api/auth/resend', { challenge: login.data.challenge })).status, 429);
  await pool.query(`UPDATE email_codes SET sent_at = now() - interval '1 minute'`);
  assert.equal((await post('/api/auth/resend', { challenge: login.data.challenge })).status, 200);
  assert.equal((await post('/api/auth/verify', { challenge: login.data.challenge, code: lastCode() })).status, 200);
});

test('после пяти неверных попыток код сгорает', async () => {
  const start = await post('/api/auth/login', { login: 'boss', password: 'password123' });
  const code = lastCode();
  for (let i = 0; i < 5; i++) await post('/api/auth/verify', { challenge: start.data.challenge, code: wrong(code) });
  assert.equal((await post('/api/auth/verify', { challenge: start.data.challenge, code })).status, 400);
});

test('если письмо не ушло, вход не выдаётся', async () => {
  await pool.query('DELETE FROM email_codes');
  failMail = true;
  const res = await post('/api/auth/login', { login: 'boss', password: 'password123' });
  assert.equal(res.status, 503);
  assert.equal(session(res.cookies), false);
});
