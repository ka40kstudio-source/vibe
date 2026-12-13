import { Router } from 'express';
import { z } from 'zod';
import { one, q } from '../db.js';
import { disconnect } from '../lib/events.js';
import { HttpError, parse, requireAuth, uuid } from '../lib/http.js';
import { USER_CARD, VIDEO_COLUMNS, VIDEO_FROM } from '../lib/sql.js';
import { collectGarbage, databaseUsage } from '../lib/storage.js';

export const admin = Router();
admin.use(requireAuth, (req, _res, next) => {
  if (!req.user!.is_admin) throw new HttpError(403, 'Только для администраторов');
  next();
});

admin.get('/stats', async (_req, res) => {
  const totals = await one(`SELECT
    (SELECT count(*)::int FROM users) AS users,
    (SELECT count(*)::int FROM users WHERE created_at > now() - interval '7 days') AS new_users,
    (SELECT count(*)::int FROM users WHERE is_banned) AS banned,
    (SELECT count(*)::int FROM videos) AS videos,
    (SELECT COALESCE(sum(views_count),0)::int FROM videos) AS views,
    (SELECT count(*)::int FROM likes) AS likes,
    (SELECT count(*)::int FROM comments) AS comments,
    (SELECT count(*)::int FROM messages) AS messages,
    (SELECT count(*)::int FROM stories WHERE expires_at > now()) AS stories,
    (SELECT count(*)::int FROM tracks) AS tracks,
    (SELECT count(*)::int FROM reports WHERE status='open') AS open_reports,
    (SELECT count(*)::int FROM users WHERE verification_requested_at IS NOT NULL) AS verification_requests`);
  const days = await q(`SELECT to_char(d, 'YYYY-MM-DD') AS day,
      (SELECT count(*)::int FROM users WHERE created_at::date = d::date) AS users,
      (SELECT count(*)::int FROM videos WHERE created_at::date = d::date) AS videos
    FROM generate_series(current_date - 13, current_date, interval '1 day') d`);
  res.json({ totals, days, storage: await databaseUsage() });
});

admin.get('/users', async (req, res) => {
  const { q: term, filter } = parse(z.object({ q: z.string().max(100).default(''), filter: z.enum(['all', 'banned', 'requests']).default('all') }), req.query);
  const where = { all: 'true', banned: 'u.is_banned', requests: 'u.verification_requested_at IS NOT NULL' }[filter];
  res.json({
    users: await q(
      `SELECT ${USER_CARD}, u.email, u.is_banned, u.is_admin, u.created_at, u.verification_requested_at,
        (SELECT count(*)::int FROM videos WHERE author_id = u.id) AS videos
       FROM users u WHERE ${where} AND (u.username::text ILIKE $1 OR u.email::text ILIKE $1 OR u.display_name ILIKE $1)
       ORDER BY u.created_at DESC LIMIT 200`,
      [`%${term.replace(/[\\%_]/g, '\\$&')}%`],
    ),
  });
});

admin.patch('/users/:id', async (req, res) => {
  const id = uuid(req.params.id);
  const d = parse(z.object({ is_banned: z.boolean().optional(), is_verified: z.boolean().optional() }), req.body);
  if (d.is_banned !== undefined) {
    const row = await one('UPDATE users SET is_banned = $2 WHERE id = $1 AND NOT is_admin RETURNING id', [id, d.is_banned]);
    if (!row) throw new HttpError(400, 'Администратора заблокировать нельзя');
    if (d.is_banned) {
      await q('DELETE FROM sessions WHERE user_id = $1', [id]);
      disconnect(id);
    }
  }
  if (d.is_verified !== undefined) await q('UPDATE users SET is_verified = $2, verification_requested_at = NULL WHERE id = $1', [id, d.is_verified]);
  res.json({ ok: true });
});

// Полное удаление: вместе с видео, историями, музыкой, комментариями и сообщениями
admin.delete('/users/:id', async (req, res) => {
  const id = uuid(req.params.id);
  const row = await one('DELETE FROM users WHERE id = $1 AND NOT is_admin RETURNING id', [id]);
  if (!row) throw new HttpError(400, 'Администратора удалить нельзя');
  disconnect(id);
  await collectGarbage();
  res.json({ ok: true });
});

admin.get('/videos', async (req, res) => {
  res.json({ videos: await q(`SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} ORDER BY v.created_at DESC LIMIT 200`, [req.user!.id]) });
});

admin.get('/reports', async (_req, res) => {
  res.json({
    reports: await q(`SELECT r.*, ru.username AS reporter,
        CASE r.target_type
          WHEN 'video' THEN (SELECT json_build_object('text', v.description, 'author', u.username, 'cover', '/media/cover/' || v.id, 'video_id', v.id) FROM videos v JOIN users u ON u.id=v.author_id WHERE v.id = r.target_id)
          WHEN 'comment' THEN (SELECT json_build_object('text', c.body, 'author', u.username, 'video_id', c.video_id) FROM comments c JOIN users u ON u.id=c.author_id WHERE c.id = r.target_id)
          ELSE (SELECT json_build_object('text', u.bio, 'author', u.username) FROM users u WHERE u.id = r.target_id)
        END AS target
      FROM reports r LEFT JOIN users ru ON ru.id = r.reporter_id ORDER BY (r.status='open') DESC, r.created_at DESC LIMIT 200`),
  });
});

admin.post('/reports/:id', async (req, res) => {
  const { action } = parse(z.object({ action: z.enum(['dismiss', 'resolve', 'delete']) }), req.body);
  const r = await one('SELECT * FROM reports WHERE id = $1', [uuid(req.params.id)]);
  if (!r) throw new HttpError(404, 'Жалоба не найдена');
  if (action === 'delete') {
    if (r.target_type === 'video') await q('DELETE FROM videos WHERE id = $1', [r.target_id]);
    else if (r.target_type === 'comment') await q('DELETE FROM comments WHERE id = $1', [r.target_id]);
    else {
      await q('UPDATE users SET is_banned = true WHERE id = $1 AND NOT is_admin', [r.target_id]);
      await q('DELETE FROM sessions WHERE user_id = $1 AND user_id IN (SELECT id FROM users WHERE is_banned)', [r.target_id]);
      disconnect(r.target_id);
    }
    await collectGarbage();
  }
  await q('UPDATE reports SET status = $3 WHERE target_type = $1 AND target_id = $2 AND (id = $4 OR $5)', [
    r.target_type, r.target_id, action === 'dismiss' ? 'dismissed' : 'resolved', r.id, action === 'delete',
  ]);
  res.json({ ok: true });
});
