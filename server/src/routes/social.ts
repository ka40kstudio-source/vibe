import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { notify, push, subscribe } from '../lib/events.js';
import { HttpError, parse, requireAuth, uuid } from '../lib/http.js';
import { prepareVideo, probe, toWebp } from '../lib/media.js';
import { USER_CARD, VIDEO_COLUMNS, VIDEO_FROM, VISIBLE } from '../lib/sql.js';
import { putFile } from '../lib/storage.js';
import { upload, uploadLimit, withTemp } from '../lib/upload.js';
import { loadVisible } from './videos.js';

// ---------- Поиск и обзор ----------
export const search = Router();
const NOT_BLOCKED = `NOT u.is_banned AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $1))`;
const like = (s: string) => s.replace(/[\\%_]/g, '\\$&');
const userCards = `SELECT ${USER_CARD}, (SELECT count(*)::int FROM follows WHERE followee_id = u.id AND accepted) AS followers,
  (SELECT CASE WHEN accepted THEN 'following' ELSE 'requested' END FROM follows WHERE follower_id = $1 AND followee_id = u.id) AS follow_state FROM users u`;
const trendingTags = (where: string) => `SELECT t.tag, count(*)::int AS videos, sum(v.views_count)::int AS views
  FROM video_tags t JOIN videos v ON v.id = t.video_id WHERE ${VISIBLE} ${where} GROUP BY t.tag ORDER BY views DESC, videos DESC LIMIT 20`;

search.get('/search', async (req, res) => {
  const uid = req.user?.id ?? null;
  const { q: raw } = parse(z.object({ q: z.string().trim().min(1).max(100) }), req.query);
  const term = like(raw.replace(/^[@#]/, ''));
  const [users, videos, tags] = await Promise.all([
    q(`${userCards} WHERE ${NOT_BLOCKED} AND (u.username::text ILIKE $2 OR u.display_name ILIKE $2) ORDER BY followers DESC LIMIT 30`, [uid, `%${term}%`]),
    q(
      `SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} WHERE ${VISIBLE} AND (v.description ILIKE $2 OR v.music ILIKE $2 OR u.username::text ILIKE $2)
       ORDER BY v.likes_count DESC, v.created_at DESC LIMIT 60`,
      [uid, `%${term}%`],
    ),
    q(trendingTags('AND t.tag ILIKE $2'), [uid, `${term}%`]),
  ]);
  res.json({ users, videos, tags });
});

search.get('/discover', async (req, res) => {
  const uid = req.user?.id ?? null;
  const [tags, videos, creators] = await Promise.all([
    q(trendingTags(''), [uid]),
    q(
      `SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} WHERE ${VISIBLE}
       ORDER BY ln(1 + v.likes_count*3 + v.comments_count*4 + v.views_count*0.2) - extract(epoch FROM now() - v.created_at)/86400/7 DESC LIMIT 30`,
      [uid],
    ),
    q(
      `${userCards} WHERE ${NOT_BLOCKED} AND u.id IS DISTINCT FROM $1 AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followee_id = u.id)
       AND EXISTS (SELECT 1 FROM videos v WHERE v.author_id = u.id) ORDER BY u.is_verified DESC, followers DESC LIMIT 12`,
      [uid],
    ),
  ]);
  res.json({ tags, videos, creators });
});

search.get('/tags/:tag', async (req, res) => {
  const tag = (req.params.tag as string).toLowerCase();
  res.json({
    videos: await q(
      `SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} JOIN video_tags t ON t.video_id = v.id AND t.tag = $2 WHERE ${VISIBLE}
       ORDER BY v.likes_count DESC, v.created_at DESC LIMIT 100`,
      [req.user?.id ?? null, tag],
    ),
  });
});

// ---------- Сообщения ----------
export const messages = Router();
messages.use(requireAuth);

const MSG = `m.id, m.sender_id, m.recipient_id, m.body, m.media_type, m.created_at, m.read_at, m.video_id,
  CASE WHEN m.media_key IS NULL THEN NULL ELSE '/media/message/' || m.id END AS media_url`;

async function peer(req: Request) {
  const p = await one(
    `SELECT ${USER_CARD}, u.allow_messages,
       EXISTS (SELECT 1 FROM blocks WHERE (blocker_id=u.id AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=u.id)) AS blocked,
       (SELECT count(*) FROM follows WHERE accepted AND ((follower_id=u.id AND followee_id=$2) OR (follower_id=$2 AND followee_id=u.id))) = 2 AS friends
     FROM users u WHERE u.username = $1 AND NOT u.is_banned AND u.id <> $2`,
    [req.params.name, req.user!.id],
  );
  if (!p) throw new HttpError(404, 'Пользователь не найден');
  p.can_send = !p.blocked && (p.allow_messages === 'everyone' || (p.allow_messages === 'friends' && p.friends));
  return p;
}

messages.get('/', async (req, res) => {
  res.json({
    conversations: await q(
      `WITH last AS (
         SELECT DISTINCT ON (other) * FROM (
           SELECT m.*, CASE WHEN sender_id = $1 THEN recipient_id ELSE sender_id END AS other
           FROM messages m WHERE sender_id = $1 OR recipient_id = $1) x
         ORDER BY other, created_at DESC)
       SELECT json_build_object('id', c.id, 'username', c.username, 'display_name', c.display_name, 'is_verified', c.is_verified, 'avatar', c.avatar) AS peer,
         l.body, l.media_type, l.video_id, l.created_at, l.sender_id,
         (SELECT count(*)::int FROM messages WHERE recipient_id = $1 AND sender_id = l.other AND read_at IS NULL) AS unread
       FROM last l JOIN (SELECT ${USER_CARD}, u.is_banned FROM users u) c ON c.id = l.other
       WHERE NOT c.is_banned AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = $1 AND blocked_id = l.other)
       ORDER BY l.created_at DESC LIMIT 200`,
      [req.user!.id],
    ),
  });
});

messages.get('/:name', async (req, res) => {
  const p = await peer(req);
  const { before } = parse(z.object({ before: z.iso.datetime().optional() }), req.query);
  const list = await q(
    `SELECT ${MSG} FROM messages m WHERE LEAST(sender_id,recipient_id) = LEAST($1::uuid,$2::uuid) AND GREATEST(sender_id,recipient_id) = GREATEST($1::uuid,$2::uuid)
     AND ($3::timestamptz IS NULL OR m.created_at < $3) ORDER BY m.created_at DESC LIMIT 60`,
    [req.user!.id, p.id, before ?? null],
  );
  // Превью пересланных видео — только если у зрителя есть доступ
  const ids = list.map((m) => m.video_id).filter(Boolean);
  const shared = ids.length ? await q(`SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} WHERE v.id = ANY($2::uuid[]) AND ${VISIBLE}`, [req.user!.id, ids]) : [];
  const byId = new Map(shared.map((v) => [v.id, v]));
  const read = await q('UPDATE messages SET read_at = now() WHERE recipient_id=$1 AND sender_id=$2 AND read_at IS NULL RETURNING id', [req.user!.id, p.id]);
  await q(`UPDATE notifications SET read_at = now() WHERE user_id=$1 AND actor_id=$2 AND type='message' AND read_at IS NULL`, [req.user!.id, p.id]);
  if (read.length) push(p.id, 'read', { by: req.user!.id });
  res.json({ peer: p, messages: list.reverse().map((m) => ({ ...m, video: m.video_id ? (byId.get(m.video_id) ?? null) : null })) });
});

const sendLimit = rateLimit({ windowMs: 60_000, limit: 60, skip: () => !config.rateLimit, message: { error: 'Слишком много сообщений' } });

messages.post('/:name', sendLimit, limitFiles, upload.single('file'), async (req, res) => {
  const message = await withTemp([req.file], async (tmp) => {
    const p = await peer(req);
    if (!p.can_send) throw new HttpError(403, 'Этот пользователь не принимает ваши сообщения');
    const d = parse(z.object({ body: z.string().trim().max(2000).default(''), video_id: z.uuid().optional() }), req.body ?? {});
    if (d.video_id) await loadVisible(req, d.video_id);
    let key: string | null = null;
    let type: 'image' | 'video' | null = null;
    if (req.file) {
      if (req.file.mimetype.startsWith('image/')) {
        const out = path.join(tmp, 'i.webp');
        await toWebp(req.file.path, out, 1600);
        key = `messages/${randomUUID()}.webp`;
        type = 'image';
        await putFile(key, out, 'image/webp');
      } else {
        const info = await probe(req.file.path);
        if (info.duration > config.maxDurationSec + 0.5) throw new HttpError(400, 'Видео в сообщении — не длиннее 3 минут');
        const video = await prepareVideo(req.file.path, info, path.join(tmp, 'v'));
        key = `messages/${randomUUID()}.${video.ext}`;
        type = 'video';
        await putFile(key, video.file, video.mime);
      }
    }
    if (!d.body && !key && !d.video_id) throw new HttpError(400, 'Пустое сообщение');
    const m = (await one(
      `INSERT INTO messages AS m (sender_id, recipient_id, body, media_key, media_type, video_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${MSG}`,
      [req.user!.id, p.id, d.body, key, type, d.video_id ?? null],
    ))!;
    await notify(p.id, req.user!.id, 'message');
    push(p.id, 'message', { from: req.user!.username });
    push(req.user!.id, 'message', { from: p.username });
    return m;
  });
  res.status(201).json({ message });
});

// Лимит загрузок применяется только к сообщениям с файлами
function limitFiles(req: Request, res: any, next: any) {
  if (req.is('multipart/form-data')) uploadLimit(req, res, next);
  else next();
}

// ---------- Уведомления, события, жалобы ----------
export const inbox = Router();

inbox.get('/events', requireAuth, (req, res) => subscribe(req.user!.id, res));

inbox.get('/unread', requireAuth, async (req, res) => {
  res.json(
    await one(
      `SELECT (SELECT count(*)::int FROM notifications WHERE user_id=$1 AND read_at IS NULL AND type <> 'message') AS notifications,
              (SELECT count(*)::int FROM messages WHERE recipient_id=$1 AND read_at IS NULL) AS messages`,
      [req.user!.id],
    ),
  );
});

inbox.get('/notifications', requireAuth, async (req, res) => {
  res.json({
    notifications: await q(
      `SELECT n.id, n.type, n.created_at, n.read_at, n.video_id,
        json_build_object('id', a.id, 'username', a.username, 'display_name', a.display_name, 'is_verified', a.is_verified, 'avatar', a.avatar) AS actor,
        c.body AS comment,
        CASE WHEN v.id IS NULL OR NOT can_view($1, v.author_id, v.visibility) THEN NULL ELSE '/media/cover/' || v.id END AS cover
       FROM notifications n
       JOIN (SELECT ${USER_CARD}, u.is_banned FROM users u) a ON a.id = n.actor_id
       LEFT JOIN videos v ON v.id = n.video_id LEFT JOIN comments c ON c.id = n.comment_id
       WHERE n.user_id = $1 AND NOT a.is_banned ORDER BY n.created_at DESC LIMIT 100`,
      [req.user!.id],
    ),
  });
});

inbox.post('/notifications/read', requireAuth, async (req, res) => {
  await q('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user!.id]);
  res.json({ ok: true });
});

const reportLimit = rateLimit({ windowMs: 60 * 60_000, limit: 30, skip: () => !config.rateLimit });

inbox.post('/reports', requireAuth, reportLimit, async (req, res) => {
  const d = parse(
    z.object({
      target_type: z.enum(['video', 'comment', 'user']),
      target_id: z.uuid(),
      reason: z.enum(['spam', 'abuse', 'violence', 'adult', 'copyright', 'fraud', 'other']),
      details: z.string().trim().max(500).default(''),
    }),
    req.body,
  );
  const table = { video: 'videos', comment: 'comments', user: 'users' }[d.target_type];
  if (!(await one(`SELECT 1 FROM ${table} WHERE id = $1`, [uuid(d.target_id)]))) throw new HttpError(404, 'Объект уже удалён');
  await q(
    `INSERT INTO reports (reporter_id, target_type, target_id, reason, details) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (reporter_id, target_type, target_id) DO UPDATE SET reason=excluded.reason, details=excluded.details, status='open', created_at=now()`,
    [req.user!.id, d.target_type, d.target_id, d.reason, d.details],
  );
  res.status(201).json({ ok: true });
});
