import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { notify, notifyMentions } from '../lib/events.js';
import { HttpError, parse, requireAuth, uuid } from '../lib/http.js';
import { USER_CARD } from '../lib/sql.js';
import { loadVisible } from './videos.js';

export const comments = Router();

const select = `SELECT c.id, c.parent_id, c.body, c.likes_count, c.created_at,
  json_build_object('id', a.id, 'username', a.username, 'display_name', a.display_name, 'is_verified', a.is_verified, 'avatar', a.avatar) AS author,
  EXISTS (SELECT 1 FROM comment_likes l WHERE l.comment_id = c.id AND l.user_id = $1) AS liked
  FROM comments c JOIN (SELECT ${USER_CARD}, u.is_banned FROM users u) a ON a.id = c.author_id
  WHERE NOT a.is_banned AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = a.id) OR (b.blocker_id = a.id AND b.blocked_id = $1))`;

comments.get('/videos/:id/comments', async (req, res) => {
  const v = await loadVisible(req, uuid(req.params.id));
  res.json({ comments: await q(`${select} AND c.video_id = $2 ORDER BY c.created_at LIMIT 1000`, [req.user?.id ?? null, v.id]) });
});

const limiter = rateLimit({ windowMs: 60_000, limit: 20, skip: () => !config.rateLimit, message: { error: 'Вы комментируете слишком часто' } });

comments.post('/videos/:id/comments', requireAuth, limiter, async (req, res) => {
  const v = await loadVisible(req, uuid(req.params.id));
  const d = parse(z.object({ body: z.string().trim().min(1, 'Напишите комментарий').max(500), reply_to: z.uuid().nullish() }), req.body);
  if (!v.allow_comments && v.author.id !== req.user!.id) throw new HttpError(403, 'Комментарии к этому видео отключены');
  let target: any;
  if (d.reply_to) {
    target = await one('SELECT id, parent_id, author_id FROM comments WHERE id = $1 AND video_id = $2', [d.reply_to, v.id]);
    if (!target) throw new HttpError(404, 'Комментарий удалён');
  }
  // Ветки одного уровня: ответ на ответ прикрепляется к корневому комментарию
  const parent = target ? (target.parent_id ?? target.id) : null;
  const { id } = (await one('INSERT INTO comments (video_id, author_id, parent_id, body) VALUES ($1,$2,$3,$4) RETURNING id', [v.id, req.user!.id, parent, d.body]))!;
  if (target) await notify(target.author_id, req.user!.id, 'reply', v.id, id);
  if (!target || target.author_id !== v.author.id) await notify(v.author.id, req.user!.id, 'comment', v.id, id);
  await notifyMentions(d.body, req.user!.id, v.id, id, [v.author.id, target?.author_id].filter(Boolean));
  res.status(201).json({ comment: await one(`${select} AND c.id = $2`, [req.user!.id, id]) });
});

comments.delete('/comments/:id', requireAuth, async (req, res) => {
  const row = await one(
    `DELETE FROM comments c USING videos v WHERE c.id = $1 AND v.id = c.video_id
     AND (c.author_id = $2 OR v.author_id = $2 OR $3) RETURNING c.id`,
    [uuid(req.params.id), req.user!.id, req.user!.is_admin],
  );
  if (!row) throw new HttpError(404, 'Комментарий не найден');
  res.json({ ok: true });
});

comments.put('/comments/:id/like', requireAuth, async (req, res) => {
  const c = await one('SELECT id, video_id FROM comments WHERE id = $1', [uuid(req.params.id)]);
  if (!c) throw new HttpError(404, 'Комментарий не найден');
  await loadVisible(req, c.video_id);
  await q('INSERT INTO comment_likes VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user!.id, c.id]);
  res.json({ ok: true });
});
comments.delete('/comments/:id/like', requireAuth, async (req, res) => {
  await q('DELETE FROM comment_likes WHERE user_id = $1 AND comment_id = $2', [req.user!.id, uuid(req.params.id)]);
  res.json({ ok: true });
});
