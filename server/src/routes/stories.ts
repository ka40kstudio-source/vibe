import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { HttpError, parse, requireAuth, uuid } from '../lib/http.js';
import { prepareVideo, probe, toWebp } from '../lib/media.js';
import { USER_CARD } from '../lib/sql.js';
import { collectGarbage, putFile } from '../lib/storage.js';
import { hasSpace, upload, uploadLimit, withTemp } from '../lib/upload.js';

export const stories = Router();
stories.use(requireAuth);

/** Живые истории, сгруппированные по авторам: свои, затем подписки, затем остальные открытые. */
stories.get('/', async (req, res) => {
  const rows = await q(
    `SELECT ${USER_CARD},
       (u.id = $1) AS own,
       EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followee_id = u.id AND f.accepted) AS followed,
       json_agg(json_build_object('id', s.id, 'kind', s.kind, 'url', '/media/story/' || s.id, 'duration', s.duration,
         'caption', s.caption, 'created_at', s.created_at,
         'seen', EXISTS (SELECT 1 FROM story_views w WHERE w.story_id = s.id AND w.user_id = $1),
         'views', CASE WHEN s.author_id = $1 THEN (SELECT count(*) FROM story_views w WHERE w.story_id = s.id AND w.user_id <> $1) END
       ) ORDER BY s.created_at) AS stories
     FROM stories s JOIN users u ON u.id = s.author_id
     WHERE s.expires_at > now() AND can_view($1, s.author_id, 'public')
     GROUP BY u.id
     ORDER BY own DESC, followed DESC, bool_and(EXISTS (SELECT 1 FROM story_views w WHERE w.story_id = s.id AND w.user_id = $1)), max(s.created_at) DESC
     LIMIT 60`,
    [req.user!.id],
  );
  res.json({ groups: rows.map(({ stories, own, followed, ...author }) => ({ author, own, stories })) });
});

stories.post('/', uploadLimit, hasSpace, upload.single('media'), async (req, res) => {
  const file = req.file;
  await withTemp([file], async (tmp) => {
    if (!file) throw new HttpError(400, 'Выберите фото или видео');
    const { caption } = parse(z.object({ caption: z.string().trim().max(200, 'Подпись — не более 200 символов').default('') }), req.body);
    let kind: 'image' | 'video' = 'image';
    let out = path.join(tmp, 'story.webp');
    let mime = 'image/webp';
    let ext = 'webp';
    let duration = 6;
    if (file.mimetype.startsWith('image/')) {
      await toWebp(file.path, out, 1080);
    } else {
      const info = await probe(file.path);
      if (info.duration > config.maxStorySec + 0.5) throw new HttpError(400, `Видео в истории — не длиннее ${config.maxStorySec} секунд`);
      const video = await prepareVideo(file.path, info, path.join(tmp, 'story'));
      ({ file: out, mime, ext } = video);
      kind = 'video';
      duration = info.duration;
    }
    const id = randomUUID();
    const key = `stories/${id}.${ext}`;
    await putFile(key, out, mime);
    await q('INSERT INTO stories (id, author_id, kind, media_key, duration, caption) VALUES ($1,$2,$3,$4,$5,$6)', [id, req.user!.id, kind, key, duration, caption]);
  });
  res.status(201).json({ ok: true });
});

stories.post('/:id/view', async (req, res) => {
  await q(
    `INSERT INTO story_views SELECT s.id, $1 FROM stories s WHERE s.id = $2 AND s.expires_at > now() AND can_view($1, s.author_id, 'public')
     ON CONFLICT DO NOTHING`,
    [req.user!.id, uuid(req.params.id)],
  );
  res.json({ ok: true });
});

stories.delete('/:id', async (req, res) => {
  const row = await one('DELETE FROM stories WHERE id = $1 AND (author_id = $2 OR $3) RETURNING id', [uuid(req.params.id), req.user!.id, req.user!.is_admin]);
  if (!row) throw new HttpError(404, 'История не найдена');
  await collectGarbage();
  res.json({ ok: true });
});
