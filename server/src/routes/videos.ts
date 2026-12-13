import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { notify, notifyMentions } from '../lib/events.js';
import { HttpError, parse, requireAuth, uuid } from '../lib/http.js';
import { frame, prepareVideo, probe, replaceAudio, toWebp } from '../lib/media.js';
import { VIDEO_COLUMNS, VIDEO_FROM, VISIBLE } from '../lib/sql.js';
import { collectGarbage, fetchFile, putFile } from '../lib/storage.js';
import { hasSpace, upload, uploadLimit, withTemp } from '../lib/upload.js';

export const videos = Router();

export async function loadVisible(req: Request, id: string) {
  const v = await one(`SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} WHERE v.id = $2 AND ${VISIBLE}`, [req.user?.id ?? null, id]);
  if (!v) throw new HttpError(404, 'Видео не найдено или недоступно');
  return v;
}

const idList = z
  .string()
  .default('')
  .transform((s) => s.split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(-300));

videos.get('/feed', async (req, res) => {
  const { type, exclude } = parse(z.object({ type: z.enum(['foryou', 'following', 'popular']).default('foryou'), exclude: idList }), req.query);
  const uid = req.user?.id ?? null;
  const params = [uid, exclude];
  const base = `${VISIBLE} AND v.id <> ALL($2::uuid[])`;
  const popularity = `ln(1 + v.likes_count*3 + v.comments_count*4 + v.saves_count*4 + v.reposts_count*5 + v.views_count*0.2)`;
  let sql: string;

  if (type === 'following') {
    if (!uid) throw new HttpError(401, 'Войдите, чтобы видеть подписки');
    // Публикации и репосты тех, на кого подписан пользователь
    sql = `WITH f AS (SELECT followee_id AS id FROM follows WHERE follower_id = $1 AND accepted),
      items AS (
        SELECT v.id, v.created_at AS at, NULL::uuid AS by FROM videos v WHERE v.author_id IN (SELECT id FROM f)
        UNION ALL
        SELECT r.video_id, r.created_at, r.user_id FROM reposts r WHERE r.user_id IN (SELECT id FROM f)
      ),
      uniq AS (SELECT DISTINCT ON (id) id, at, by FROM items ORDER BY id, at DESC)
      SELECT ${VIDEO_COLUMNS}, (SELECT display_name FROM users WHERE id = uniq.by) AS reposted_by
      ${VIDEO_FROM} JOIN uniq ON uniq.id = v.id WHERE ${base} ORDER BY uniq.at DESC LIMIT 8`;
  } else if (type === 'popular') {
    sql = `SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} WHERE ${base}
      ORDER BY ${popularity} - extract(epoch FROM now() - v.created_at)/86400/7 DESC, v.created_at DESC LIMIT 8`;
  } else {
    // Рекомендации: интересы (теги и авторы из действий пользователя) + популярность + свежесть − уже просмотренное
    sql = `WITH signals AS (
        SELECT video_id, 3.0 AS w FROM likes WHERE user_id = $1
        UNION ALL SELECT video_id, 4 FROM saves WHERE user_id = $1
        UNION ALL SELECT video_id, 4 FROM reposts WHERE user_id = $1
        UNION ALL SELECT video_id, 3 FROM comments WHERE author_id = $1
        UNION ALL SELECT w.video_id, CASE WHEN w.watched >= x.duration*0.8 THEN 2 WHEN w.watched < 2 THEN -1 ELSE 0.3 END
          FROM views w JOIN videos x ON x.id = w.video_id WHERE w.user_id = $1
      ),
      tag_w AS (SELECT t.tag, sum(s.w) AS w FROM signals s JOIN video_tags t USING (video_id) GROUP BY t.tag),
      author_w AS (SELECT x.author_id, sum(s.w) AS w FROM signals s JOIN videos x ON x.id = s.video_id GROUP BY x.author_id)
      SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM}
      WHERE ${base}
      ORDER BY
        ${popularity}
        + 4 * exp(-extract(epoch FROM now() - v.created_at)/86400/3)
        + 2 * ln(1 + greatest(0, COALESCE((SELECT sum(tag_w.w) FROM video_tags t JOIN tag_w USING (tag) WHERE t.video_id = v.id), 0)))
        + ln(1 + greatest(0, COALESCE((SELECT w FROM author_w WHERE author_w.author_id = v.author_id), 0)))
        - CASE WHEN EXISTS (SELECT 1 FROM views w WHERE w.user_id = $1 AND w.video_id = v.id) THEN 12 ELSE 0 END
        - CASE WHEN v.author_id = $1 THEN 6 ELSE 0 END
        + random() DESC
      LIMIT 8`;
  }
  res.json({ videos: await q(sql, params) });
});

videos.get('/history', requireAuth, async (req, res) => {
  res.json({
    videos: await q(
      `SELECT ${VIDEO_COLUMNS}, w.viewed_at ${VIDEO_FROM} JOIN views w ON w.video_id = v.id AND w.user_id = $1
       WHERE NOT w.hidden AND ${VISIBLE} ORDER BY w.viewed_at DESC LIMIT 100`,
      [req.user!.id],
    ),
  });
});
videos.delete('/history', requireAuth, async (req, res) => {
  await q('UPDATE views SET hidden = true WHERE user_id = $1', [req.user!.id]);
  res.json({ ok: true });
});

videos.get('/:id', async (req, res) => {
  res.json({ video: await loadVisible(req, uuid(req.params.id)) });
});

const meta = z.object({
  description: z.string().trim().max(2000, 'Описание — не более 2000 символов').default(''),
  music: z.string().trim().max(100).default(''),
  visibility: z.enum(['public', 'followers', 'private']).default('public'),
  allow_comments: z.enum(['true', 'false']).default('true'),
  track_id: z.union([z.literal(''), z.uuid()]).default(''),
  cover_time: z.coerce.number().min(0).max(180).default(0),
});

export const hashtags = (text: string) => [...new Set([...text.matchAll(/#([\p{L}\p{N}_]{1,50})/gu)].map((m) => m[1].toLowerCase()))].slice(0, 30);

videos.post('/', requireAuth, uploadLimit, hasSpace, upload.fields([{ name: 'video', maxCount: 1 }, { name: 'cover', maxCount: 1 }]), async (req, res) => {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const file = files?.video?.[0];
  const cover = files?.cover?.[0];
  const id = await withTemp([file, cover], async (tmp) => {
    if (!file) throw new HttpError(400, 'Выберите видеофайл');
    const d = parse(meta, req.body);
    const info = await probe(file.path);
    if (info.duration > config.maxDurationSec + 0.5) throw new HttpError(400, 'Максимальная длительность — 3 минуты');
    const video = await prepareVideo(file.path, info, path.join(tmp, 'video'));
    const track = d.track_id ? await one('SELECT id, title, artist, media_key FROM tracks WHERE id = $1', [d.track_id]) : undefined;
    if (d.track_id && !track) throw new HttpError(404, 'Эта музыка уже удалена');
    if (track) {
      const audio = path.join(tmp, 'track.m4a');
      await fetchFile(track.media_key, audio);
      const mixed = path.join(tmp, `mixed.${video.ext}`);
      await replaceAudio(video.file, audio, info.duration, mixed);
      video.file = mixed;
    }

    const coverOut = path.join(tmp, 'cover.webp');
    let source = cover?.path;
    if (!source) {
      source = path.join(tmp, 'frame.png');
      await frame(video.file, Math.min(d.cover_time, Math.max(0, info.duration - 0.2)), source);
    }
    await toWebp(source, coverOut, 720);

    const vid = randomUUID();
    const videoKey = `videos/${vid}.${video.ext}`;
    const coverKey = `covers/${vid}.webp`;
    await putFile(videoKey, video.file, video.mime);
    await putFile(coverKey, coverOut, 'image/webp');
    const user = (await one('SELECT display_name, username FROM users WHERE id = $1', [req.user!.id]))!;
    await q(
      `INSERT INTO videos (id, author_id, description, music, video_key, cover_key, mime, width, height, duration, visibility, allow_comments, track_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [vid, req.user!.id, d.description, track ? [track.title, track.artist].filter(Boolean).join(' — ') : d.music || `Оригинальный звук — ${user.display_name}`, videoKey, coverKey, video.mime, info.width, info.height, info.duration, d.visibility, d.allow_comments === 'true', track?.id ?? null],
    );
    for (const tag of hashtags(d.description)) await q('INSERT INTO video_tags VALUES ($1,$2) ON CONFLICT DO NOTHING', [vid, tag]);
    await notifyMentions(d.description, req.user!.id, vid, null);
    return vid;
  });
  res.status(201).json({ video: await loadVisible(req, id) });
});

videos.patch('/:id', requireAuth, async (req, res) => {
  const id = uuid(req.params.id);
  const d = parse(
    z.object({ description: z.string().trim().max(2000), visibility: z.enum(['public', 'followers', 'private']), allow_comments: z.boolean() }),
    req.body,
  );
  const row = await one('UPDATE videos SET description=$3, visibility=$4, allow_comments=$5 WHERE id=$1 AND author_id=$2 RETURNING id', [
    id, req.user!.id, d.description, d.visibility, d.allow_comments,
  ]);
  if (!row) throw new HttpError(404, 'Видео не найдено');
  await q('DELETE FROM video_tags WHERE video_id = $1', [id]);
  for (const tag of hashtags(d.description)) await q('INSERT INTO video_tags VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, tag]);
  res.json({ video: await loadVisible(req, id) });
});

videos.delete('/:id', requireAuth, async (req, res) => {
  const row = await one('DELETE FROM videos WHERE id = $1 AND (author_id = $2 OR $3) RETURNING id', [uuid(req.params.id), req.user!.id, req.user!.is_admin]);
  if (!row) throw new HttpError(404, 'Видео не найдено');
  await collectGarbage();
  res.json({ ok: true });
});

const TOGGLES = { like: { table: 'likes', count: 'likes_count' }, save: { table: 'saves', count: 'saves_count' }, repost: { table: 'reposts', count: 'reposts_count' } } as const;
for (const [action, { table, count }] of Object.entries(TOGGLES)) {
  // PUT ставит, DELETE снимает — повторные запросы безопасны
  videos.put(`/:id/${action}`, requireAuth, async (req, res) => {
    const v = await loadVisible(req, uuid(req.params.id));
    const added = await one(`INSERT INTO ${table} (user_id, video_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING video_id`, [req.user!.id, v.id]);
    if (added && action !== 'save') await notify(v.author.id, req.user!.id, action as 'like' | 'repost', v.id);
    res.json(await one(`SELECT ${count} AS count FROM videos WHERE id = $1`, [v.id]));
  });
  videos.delete(`/:id/${action}`, requireAuth, async (req, res) => {
    const id = uuid(req.params.id);
    await q(`DELETE FROM ${table} WHERE user_id = $1 AND video_id = $2`, [req.user!.id, id]);
    res.json((await one(`SELECT ${count} AS count FROM videos WHERE id = $1`, [id])) ?? { count: 0 });
  });
}

const viewLimit = rateLimit({ windowMs: 60_000, limit: 240, skip: () => !config.rateLimit });

videos.post('/:id/view', viewLimit, async (req, res) => {
  const v = await loadVisible(req, uuid(req.params.id));
  const { watched } = parse(z.object({ watched: z.number().min(0).max(36000) }), req.body);
  const uid = req.user?.id ?? null;
  const viewer = uid ?? req.cookies?.vid;
  if (!viewer) return void res.json({ views: v.views_count });
  const keep = uid ? (await one('SELECT keep_history FROM users WHERE id = $1', [uid]))!.keep_history : false;
  const row = (await one(
    `INSERT INTO views (viewer, user_id, video_id, watched, hidden) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (viewer, video_id) DO UPDATE SET watched = greatest(views.watched, excluded.watched), hidden = excluded.hidden, viewed_at = now()
     RETURNING (xmax = 0) AS fresh`,
    [viewer, uid, v.id, watched, !keep],
  ))!;
  if (row.fresh) await q('UPDATE videos SET views_count = views_count + 1 WHERE id = $1', [v.id]);
  res.json({ views: v.views_count + (row.fresh ? 1 : 0) });
});
