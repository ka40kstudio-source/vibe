import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { HttpError, parse, requireAuth } from '../lib/http.js';
import { mailEnabled, sendCode, sendReset } from '../lib/mail.js';
import { USER_CARD } from '../lib/sql.js';

const DAY = 86_400_000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const cookie = { httpOnly: true, sameSite: 'lax' as const, secure: config.cookieSecure, path: '/' };

async function startSession(res: Response, userId: string) {
  const token = randomBytes(32).toString('base64url');
  await q(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2, now() + interval '30 days')`, [sha(token), userId]);
  res.cookie('sid', token, { ...cookie, maxAge: 30 * DAY });
}

export async function session(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.sid;
  if (token) {
    req.user = await one(
      `SELECT u.id, u.username, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.is_banned`,
      [sha(token)],
    );
  }
  // Анонимный идентификатор для подсчёта просмотров гостей
  if (!req.user && !req.cookies?.vid) {
    const vid = randomUUID();
    req.cookies.vid = vid;
    res.cookie('vid', vid, { ...cookie, maxAge: 365 * DAY });
  }
  next();
}

export const me = (id: string) =>
  one(
    `SELECT ${USER_CARD}, u.email, u.bio, u.is_admin, u.is_private, u.allow_messages, u.show_liked, u.keep_history, u.notify,
       u.verification_requested_at
     FROM users u WHERE u.id = $1`,
    [id],
  );

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, skip: () => !config.rateLimit, message: { error: 'Слишком много попыток. Подождите немного' } });

// Отдельный лимит: проверка имени идёт по мере набора и не должна мешать входу
const nameLimiter = rateLimit({ windowMs: 60_000, limit: 60, skip: () => !config.rateLimit });

const email = z.email('Введите корректный email').max(200).transform((s) => s.toLowerCase());
const password = z.string().min(8, 'Пароль — не менее 8 символов').max(72, 'Пароль — не более 72 символов');
export const username = z
  .string()
  .regex(/^[a-zA-Z0-9_.]{3,24}$/, 'Имя пользователя: 3–24 символа, латиница, цифры, _ и .')
  .refine((s) => !['admin', 'api', 'media', 'settings', 'support', 'vibe', 'pulse'].includes(s.toLowerCase()), 'Это имя зарезервировано');

export const auth = Router();

auth.get('/me', async (req, res) => {
  res.json({ user: req.user ? await me(req.user.id) : null, maxVideoMb: config.maxVideoMb });
});

auth.get('/username/:name', nameLimiter, async (req, res) => {
  const ok = username.safeParse(req.params.name).success;
  const taken = ok && (await one('SELECT 1 FROM users WHERE username = $1', [req.params.name]));
  res.json({ available: ok && !taken });
});

async function createUser(email: string, hash: string, username: string, name: string) {
  try {
    const row = await one(
      `INSERT INTO users (email, password_hash, username, display_name, is_admin) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [email, hash, username, name, email === config.adminEmail],
    );
    return row!.id as string;
  } catch (e: any) {
    if (e.code === '23505') throw new HttpError(409, e.constraint.includes('email') ? 'Этот email уже зарегистрирован' : 'Это имя пользователя занято');
    throw e;
  }
}

/** Отправляет новый код. Не чаще раза в минуту и не больше пяти писем на одну попытку. */
async function deliver(challenge: string, email: string) {
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  await q(`UPDATE email_codes SET code_hash = $2, attempts = 0, sends = sends + 1, sent_at = now(), expires_at = now() + interval '10 minutes' WHERE id = $1`, [challenge, sha(challenge + code)]);
  try {
    await sendCode(email, code);
  } catch (e) {
    console.error('mail failed', e);
    await q('DELETE FROM email_codes WHERE id = $1', [challenge]);
    throw new HttpError(503, 'Не удалось отправить письмо. Попробуйте позже');
  }
}

async function startChallenge(purpose: 'register' | 'login', email: string, payload: object) {
  const recent = await one(`SELECT 1 FROM email_codes WHERE email = $1 AND sent_at > now() - interval '30 seconds'`, [email]);
  if (recent) throw new HttpError(429, 'Код уже отправлен. Повторить можно через 30 секунд');
  await q('DELETE FROM email_codes WHERE email = $1 OR expires_at < now()', [email]);
  const id = randomUUID();
  await q(`INSERT INTO email_codes (id, purpose, email, payload, expires_at) VALUES ($1,$2,$3,$4, now() + interval '10 minutes')`, [id, purpose, email, payload]);
  await deliver(id, email);
  const [name, domain] = email.split('@');
  return { challenge: id, email: `${name.slice(0, 2)}***@${domain}` };
}

auth.post('/register', limiter, async (req, res) => {
  const d = parse(z.object({ email, password, username, display_name: z.string().trim().min(1, 'Укажите имя').max(40) }), req.body);
  const hash = await bcrypt.hash(d.password, 11);
  if (mailEnabled) {
    const taken = await one('SELECT email = $1 AS same_email FROM users WHERE email = $1 OR username = $2 LIMIT 1', [d.email, d.username]);
    if (taken) throw new HttpError(409, taken.same_email ? 'Этот email уже зарегистрирован' : 'Это имя пользователя занято');
    return void res.json(await startChallenge('register', d.email, { hash, username: d.username, display_name: d.display_name }));
  }
  const id = await createUser(d.email, hash, d.username, d.display_name);
  await startSession(res, id);
  res.status(201).json({ user: await me(id) });
});

// Одинаковое время ответа независимо от того, есть ли аккаунт
const dummyHash = bcrypt.hashSync('dummy-password', 11);

auth.post('/login', limiter, async (req, res) => {
  const d = parse(z.object({ login: z.string().trim().min(1, 'Введите email или имя пользователя'), password: z.string().min(1, 'Введите пароль') }), req.body);
  const u = await one('SELECT id, email, password_hash, is_banned FROM users WHERE email = $1 OR username = $1', [d.login.replace(/^@/, '')]);
  const ok = await bcrypt.compare(d.password, u?.password_hash ?? dummyHash);
  if (!u || !ok) throw new HttpError(401, 'Неверный логин или пароль');
  if (u.is_banned) throw new HttpError(403, 'Аккаунт заблокирован администрацией');
  if (mailEnabled) return void res.json(await startChallenge('login', u.email, { user_id: u.id, hash: u.password_hash }));
  await startSession(res, u.id);
  res.json({ user: await me(u.id) });
});

auth.post('/verify', limiter, async (req, res) => {
  const d = parse(z.object({ challenge: z.uuid(), code: z.string().trim().regex(/^\d{6}$/, 'Код состоит из 6 цифр') }), req.body);
  // Счётчик попыток увеличивается тем же запросом, что и проверка: перебор параллельными запросами не проходит
  const row = await one('UPDATE email_codes SET attempts = attempts + 1 WHERE id = $1 AND expires_at > now() AND attempts < 5 RETURNING *', [d.challenge]);
  if (!row) throw new HttpError(400, 'Код устарел. Запросите новый');
  if (row.code_hash !== sha(d.challenge + d.code)) throw new HttpError(400, 'Неверный код');
  const used = await one('DELETE FROM email_codes WHERE id = $1 RETURNING id', [d.challenge]);
  if (!used) throw new HttpError(400, 'Код уже использован');
  const p = row.payload;
  let id: string;
  if (row.purpose === 'register') {
    id = await createUser(row.email, p.hash, p.username, p.display_name);
  } else {
    // Пароль могли сменить, а аккаунт заблокировать, пока шло письмо
    const u = await one('SELECT id FROM users WHERE id = $1 AND password_hash = $2 AND NOT is_banned', [p.user_id, p.hash]);
    if (!u) throw new HttpError(401, 'Войдите ещё раз');
    id = u.id;
  }
  await startSession(res, id);
  res.json({ user: await me(id) });
});

auth.post('/resend', limiter, async (req, res) => {
  const d = parse(z.object({ challenge: z.uuid() }), req.body);
  const row = await one(`SELECT email, sends, sent_at > now() - interval '30 seconds' AS recent FROM email_codes WHERE id = $1 AND expires_at > now()`, [d.challenge]);
  if (!row || row.sends >= 5) throw new HttpError(400, 'Начните заново');
  if (row.recent) throw new HttpError(429, 'Повторить можно через 30 секунд');
  await deliver(d.challenge, row.email);
  res.json({ ok: true });
});

auth.post('/logout', async (req, res) => {
  if (req.cookies?.sid) await q('DELETE FROM sessions WHERE token_hash = $1', [sha(req.cookies.sid)]);
  res.clearCookie('sid', cookie).json({ ok: true });
});

auth.post('/forgot', limiter, async (req, res) => {
  const d = parse(z.object({ email }), req.body);
  const u = await one('SELECT id FROM users WHERE email = $1', [d.email]);
  if (u) {
    const token = randomBytes(32).toString('base64url');
    await q('DELETE FROM password_resets WHERE user_id = $1', [u.id]);
    await q(`INSERT INTO password_resets VALUES ($1,$2, now() + interval '1 hour')`, [sha(token), u.id]);
    sendReset(d.email, `${config.appUrl}/reset?token=${token}`).catch((e) => console.error('mail failed', e));
  }
  res.json({ ok: true });
});

auth.post('/reset', limiter, async (req, res) => {
  const d = parse(z.object({ token: z.string().min(10), password }), req.body);
  const row = await one('DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING user_id', [sha(d.token)]);
  if (!row) throw new HttpError(400, 'Ссылка устарела или уже использована');
  await q('UPDATE users SET password_hash = $2 WHERE id = $1', [row.user_id, await bcrypt.hash(d.password, 11)]);
  await q('DELETE FROM sessions WHERE user_id = $1', [row.user_id]);
  res.json({ ok: true });
});

auth.post('/password', requireAuth, limiter, async (req, res) => {
  const d = parse(z.object({ current: z.string(), password }), req.body);
  const u = (await one('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]))!;
  if (!(await bcrypt.compare(d.current, u.password_hash))) throw new HttpError(400, 'Текущий пароль неверен');
  await q('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user!.id, await bcrypt.hash(d.password, 11)]);
  await q('DELETE FROM sessions WHERE user_id = $1', [req.user!.id]);
  await startSession(res, req.user!.id);
  res.json({ ok: true });
});
