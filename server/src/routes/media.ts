import { Router } from 'express';
import { one } from '../db.js';
import { HttpError, requireAuth, uuid } from '../lib/http.js';
import { sendFile } from '../lib/storage.js';

// Файлы отдаются только после проверки прав
export const media = Router();

async function videoRow(viewer: string | null, id: string) {
  const v = await one('SELECT video_key, cover_key, author_id, mime FROM videos v WHERE id = $2 AND can_view($1, v.author_id, v.visibility)', [viewer, id]);
  if (!v) throw new HttpError(404, 'Не найдено');
  return v;
}

media.get('/video/:id', async (req, res) => {
  const v = await videoRow(req.user?.id ?? null, uuid(req.params.id));
  let name: string | undefined;
  if (req.query.download) {
    if (!req.user) throw new HttpError(401, 'Войдите, чтобы скачать видео');
    name = `pulse-${(req.params.id as string).slice(0, 8)}.${v.video_key.split('.').pop()}`;
  }
  await sendFile(res, v.video_key, name);
});

media.get('/cover/:id', async (req, res) => {
  const v = await videoRow(req.user?.id ?? null, uuid(req.params.id));
  await sendFile(res, v.cover_key);
});

media.get('/avatar/:id', async (req, res) => {
  const u = await one('SELECT avatar_key FROM users WHERE id = $1', [uuid(req.params.id)]);
  if (!u?.avatar_key) throw new HttpError(404, 'Не найдено');
  await sendFile(res, u.avatar_key);
});

media.get('/message/:id', requireAuth, async (req, res) => {
  const m = await one('SELECT media_key FROM messages WHERE id = $1 AND (sender_id = $2 OR recipient_id = $2) AND media_key IS NOT NULL', [uuid(req.params.id), req.user!.id]);
  if (!m) throw new HttpError(404, 'Не найдено');
  await sendFile(res, m.media_key);
});

media.get('/story/:id', requireAuth, async (req, res) => {
  const s = await one(`SELECT media_key FROM stories WHERE id = $2 AND expires_at > now() AND can_view($1, author_id, 'public')`, [req.user!.id, uuid(req.params.id)]);
  if (!s) throw new HttpError(404, 'Не найдено');
  await sendFile(res, s.media_key);
});

media.get('/track/:id', async (req, res) => {
  const t = await one('SELECT media_key FROM tracks t JOIN users u ON u.id = t.uploader_id WHERE t.id = $1 AND NOT u.is_banned', [uuid(req.params.id)]);
  if (!t) throw new HttpError(404, 'Не найдено');
  await sendFile(res, t.media_key);
});
