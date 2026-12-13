import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { one, q } from '../db.js';
import { disconnect, notify } from '../lib/events.js';
import { HttpError, parse, requireAuth } from '../lib/http.js';
import { toWebp } from '../lib/media.js';
import { USER_CARD, VIDEO_COLUMNS, VIDEO_FROM, VISIBLE } from '../lib/sql.js';
import { collectGarbage, putFile } from '../lib/storage.js';
import { upload, uploadLimit, withTemp } from '../lib/upload.js';
import { me, username } from './auth.js';

export const users = Router();

async function find(name: string, viewer: string | null, allowBlocked = false) {
  const u = await one(
    `SELECT ${USER_CARD}, u.bio, u.is_private, u.show_liked, u.allow_messages, u.is_banned,
      (SELECT count(*)::int FROM follows WHERE followee_id = u.id AND accepted) AS followers,
      (SELECT count(*)::int FROM follows WHERE follower_id = u.id AND accepted) AS following,
      (SELECT COALESCE(sum(likes_count),0)::int FROM videos WHERE author_id = u.id) AS likes,
      (SELECT CASE WHEN accepted THEN 'following' ELSE 'requested' END FROM follows WHERE follower_id = $2 AND followee_id = u.id) AS follow_state,
      EXISTS (SELECT 1 FROM follows WHERE follower_id = u.id AND followee_id = $2 AND accepted) AS follows_me,
      EXISTS (SELECT 1 FROM blocks WHERE blocker_id = $2 AND blocked_id = u.id) AS blocked_by_me,
      EXISTS (SELECT 1 FROM blocks WHERE blocker_id = u.id AND blocked_id = $2) AS blocked_me
     FROM users u WHERE u.username = $1`,
    [name, viewer],
  );
  if (!u || (u.is_banned && u.id !== viewer) || (u.blocked_me && !allowBlocked)) throw new HttpError(404, 'Пользователь не найден');
  return u;
}

const canSeeContent = (u: any, viewer: string | null) => u.id === viewer || (!u.blocked_by_me && (!u.is_private || u.follow_state === 'following'));

users.get('/:name', async (req, res) => {
  const viewer = req.user?.id ?? null;
  const u = await find(req.params.name as string, viewer);
  const can_message =
    !!viewer && u.id !== viewer && !u.blocked_by_me &&
    (u.allow_messages === 'everyone' || (u.allow_messages === 'friends' && u.follow_state === 'following' && u.follows_me));
  res.json({ user: { ...u, can_view: canSeeContent(u, viewer), can_message } });
});

users.get('/:name/videos', async (req, res) => {
  const viewer = req.user?.id ?? null;
  const { tab } = parse(z.object({ tab: z.enum(['videos', 'reposts', 'liked', 'saved']).default('videos') }), req.query);
  const u = await find(req.params.name as string, viewer);
  const own = u.id === viewer;
  if (!canSeeContent(u, viewer)) return void res.json({ videos: [], hidden: true });
  if (tab === 'saved' && !own) return void res.json({ videos: [], hidden: true });
  if (tab === 'liked' && !own && !u.show_liked) return void res.json({ videos: [], hidden: true });
  const join = {
    videos: 'JOIN (SELECT id AS video_id, created_at FROM videos WHERE author_id = $2) t ON t.video_id = v.id',
    reposts: 'JOIN reposts t ON t.video_id = v.id AND t.user_id = $2',
    liked: 'JOIN likes t ON t.video_id = v.id AND t.user_id = $2',
    saved: 'JOIN saves t ON t.video_id = v.id AND t.user_id = $2',
  }[tab];
  res.json({ videos: await q(`SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} ${join} WHERE ${VISIBLE} ORDER BY t.created_at DESC LIMIT 200`, [viewer, u.id]) });
});

users.get('/:name/:list', async (req, res) => {
  const list = req.params.list as string;
  if (list !== 'followers' && list !== 'following') throw new HttpError(404, 'Не найдено');
  const viewer = req.user?.id ?? null;
  const u = await find(req.params.name as string, viewer);
  if (!canSeeContent(u, viewer)) return void res.json({ users: [] });
  const [mine, other] = list === 'followers' ? ['followee_id', 'follower_id'] : ['follower_id', 'followee_id'];
  res.json({
    users: await q(
      `SELECT ${USER_CARD},
        (SELECT CASE WHEN accepted THEN 'following' ELSE 'requested' END FROM follows WHERE follower_id = $1 AND followee_id = u.id) AS follow_state
       FROM follows f JOIN users u ON u.id = f.${other} WHERE f.${mine} = $2 AND f.accepted AND NOT u.is_banned
       AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = u.id AND blocked_id = $1)
       ORDER BY f.created_at DESC LIMIT 500`,
      [viewer, u.id],
    ),
  });
});

users.put('/:name/follow', requireAuth, async (req, res) => {
  const u = await find(req.params.name as string, req.user!.id);
  if (u.id === req.user!.id) throw new HttpError(400, 'Нельзя подписаться на себя');
  if (u.blocked_by_me) throw new HttpError(400, 'Сначала разблокируйте пользователя');
  const added = await one('INSERT INTO follows (follower_id, followee_id, accepted) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING accepted', [
    req.user!.id, u.id, !u.is_private,
  ]);
  if (added) await notify(u.id, req.user!.id, added.accepted ? 'follow' : 'follow_request');
  const row = (await one('SELECT accepted FROM follows WHERE follower_id=$1 AND followee_id=$2', [req.user!.id, u.id]))!;
  res.json({ follow_state: row.accepted ? 'following' : 'requested' });
});

users.delete('/:name/follow', requireAuth, async (req, res) => {
  const u = await find(req.params.name as string, req.user!.id);
  await q('DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2', [req.user!.id, u.id]);
  res.json({ follow_state: null });
});

users.put('/:name/block', requireAuth, async (req, res) => {
  const u = await find(req.params.name as string, req.user!.id, true);
  if (u.id === req.user!.id) throw new HttpError(400, 'Нельзя заблокировать себя');
  await q('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user!.id, u.id]);
  await q('DELETE FROM follows WHERE (follower_id=$1 AND followee_id=$2) OR (follower_id=$2 AND followee_id=$1)', [req.user!.id, u.id]);
  await q('DELETE FROM notifications WHERE (user_id=$1 AND actor_id=$2) OR (user_id=$2 AND actor_id=$1)', [req.user!.id, u.id]);
  res.json({ ok: true });
});
users.delete('/:name/block', requireAuth, async (req, res) => {
  await q('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = (SELECT id FROM users WHERE username = $2)', [req.user!.id, req.params.name]);
  res.json({ ok: true });
});

export const account = Router();
account.use(requireAuth);

account.patch('/profile', async (req, res) => {
  const d = parse(
    z.object({ display_name: z.string().trim().min(1, 'Укажите имя').max(40), username, bio: z.string().trim().max(200, 'Описание — не более 200 символов') }),
    req.body,
  );
  try {
    await q('UPDATE users SET display_name=$2, username=$3, bio=$4 WHERE id=$1', [req.user!.id, d.display_name, d.username, d.bio]);
  } catch (e: any) {
    if (e.code === '23505') throw new HttpError(409, 'Это имя пользователя занято');
    throw e;
  }
  res.json({ user: await me(req.user!.id) });
});

account.post('/avatar', uploadLimit, upload.single('avatar'), async (req, res) => {
  await withTemp([req.file], async (tmp) => {
    if (!req.file) throw new HttpError(400, 'Выберите изображение');
    if (req.file.size > 15 * 1024 * 1024) throw new HttpError(400, 'Изображение — не более 15 МБ');
    const out = path.join(tmp, 'a.webp');
    await toWebp(req.file.path, out, 320, 320);
    const key = `avatars/${randomUUID()}.webp`;
    await putFile(key, out, 'image/webp');
    await q('INSERT INTO file_garbage SELECT avatar_key FROM users WHERE id=$1 AND avatar_key IS NOT NULL ON CONFLICT DO NOTHING', [req.user!.id]);
    await q('UPDATE users SET avatar_key=$2 WHERE id=$1', [req.user!.id, key]);
  });
  await collectGarbage();
  res.json({ user: await me(req.user!.id) });
});

account.patch('/settings', async (req, res) => {
  const d = parse(
    z.object({
      is_private: z.boolean().optional(),
      show_liked: z.boolean().optional(),
      keep_history: z.boolean().optional(),
      allow_messages: z.enum(['everyone', 'friends', 'nobody']).optional(),
      notify: z.partialRecord(z.enum(['follows', 'likes', 'comments', 'mentions', 'messages']), z.boolean()).optional(),
    }),
    req.body,
  );
  await q(
    `UPDATE users SET is_private = COALESCE($2, is_private), show_liked = COALESCE($3, show_liked),
      keep_history = COALESCE($4, keep_history), allow_messages = COALESCE($5, allow_messages), notify = notify || $6::jsonb WHERE id = $1`,
    [req.user!.id, d.is_private ?? null, d.show_liked ?? null, d.keep_history ?? null, d.allow_messages ?? null, JSON.stringify(d.notify ?? {})],
  );
  // Открытие аккаунта принимает все ожидающие заявки
  if (d.is_private === false) {
    await q('UPDATE follows SET accepted = true WHERE followee_id = $1', [req.user!.id]);
    await q(`DELETE FROM notifications WHERE user_id = $1 AND type = 'follow_request'`, [req.user!.id]);
  }
  res.json({ user: await me(req.user!.id) });
});

account.get('/blocked', async (req, res) => {
  res.json({ users: await q(`SELECT ${USER_CARD} FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1 ORDER BY b.created_at DESC`, [req.user!.id]) });
});

account.post('/requests/:id', async (req, res) => {
  const { accept } = parse(z.object({ accept: z.boolean() }), req.body);
  const follower = parse(z.uuid(), req.params.id);
  const params = [follower, req.user!.id];
  if (accept) {
    const row = await one('UPDATE follows SET accepted = true WHERE follower_id=$1 AND followee_id=$2 AND NOT accepted RETURNING 1', params);
    if (row) await notify(follower, req.user!.id, 'follow_accept');
  } else await q('DELETE FROM follows WHERE follower_id=$1 AND followee_id=$2 AND NOT accepted', params);
  await q(`DELETE FROM notifications WHERE user_id=$2 AND actor_id=$1 AND type='follow_request'`, params);
  res.json({ ok: true });
});

account.post('/verification', async (req, res) => {
  await q('UPDATE users SET verification_requested_at = now() WHERE id = $1 AND NOT is_verified', [req.user!.id]);
  res.json({ user: await me(req.user!.id) });
});

account.delete('/', async (req, res) => {
  const { password } = parse(z.object({ password: z.string() }), req.body);
  const u = (await one('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]))!;
  if (!(await bcrypt.compare(password, u.password_hash))) throw new HttpError(400, 'Неверный пароль');
  await q('DELETE FROM users WHERE id = $1', [req.user!.id]);
  disconnect(req.user!.id);
  await collectGarbage();
  res.clearCookie('sid').json({ ok: true });
});
