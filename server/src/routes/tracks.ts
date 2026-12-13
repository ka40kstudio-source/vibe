import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { HttpError, parse, requireAuth, uuid } from '../lib/http.js';
import { prepareAudio } from '../lib/media.js';
import { VIDEO_COLUMNS, VIDEO_FROM, VISIBLE } from '../lib/sql.js';
import { collectGarbage, putFile } from '../lib/storage.js';
import { hasSpace, upload, uploadLimit, withTemp } from '../lib/upload.js';

export const tracks = Router();

const TRACK = `t.id, t.title, t.artist, t.duration, t.created_at, t.uploader_id, u.username AS uploader,
  '/media/track/' || t.id AS url, (SELECT count(*)::int FROM videos WHERE track_id = t.id) AS uses
  FROM tracks t JOIN users u ON u.id = t.uploader_id AND NOT u.is_banned`;

tracks.get('/', async (req, res) => {
  const { q: term, sort } = parse(z.object({ q: z.string().max(80).default(''), sort: z.enum(['new', 'top']).default('top') }), req.query);
  res.json({
    tracks: await q(
      `SELECT ${TRACK} WHERE t.title ILIKE $1 OR t.artist ILIKE $1 ORDER BY ${sort === 'top' ? 'uses DESC,' : ''} t.created_at DESC LIMIT 100`,
      [`%${term.replace(/[\\%_]/g, '\\$&')}%`],
    ),
  });
});

tracks.get('/:id', async (req, res) => {
  const id = uuid(req.params.id);
  const track = await one(`SELECT ${TRACK} WHERE t.id = $1`, [id]);
  if (!track) throw new HttpError(404, 'Музыка не найдена');
  const videos = await q(`SELECT ${VIDEO_COLUMNS} ${VIDEO_FROM} WHERE v.track_id = $2 AND ${VISIBLE} ORDER BY v.created_at DESC LIMIT 100`, [req.user?.id ?? null, id]);
  res.json({ track, videos });
});

tracks.post('/', requireAuth, uploadLimit, hasSpace, upload.single('audio'), async (req, res) => {
  const file = req.file;
  const id = randomUUID();
  await withTemp([file], async (tmp) => {
    if (!file) throw new HttpError(400, 'Выберите аудиофайл');
    if (file.size > config.maxAudioMb * 1024 * 1024) throw new HttpError(400, `Аудио — не больше ${config.maxAudioMb} МБ`);
    const d = parse(z.object({ title: z.string().trim().min(1, 'Введите название').max(80), artist: z.string().trim().max(80).default('') }), req.body);
    const out = path.join(tmp, 'track.m4a');
    const duration = await prepareAudio(file.path, out);
    if (duration < 1) throw new HttpError(400, 'Слишком короткая запись');
    const key = `tracks/${id}.m4a`;
    await putFile(key, out, 'audio/mp4');
    await q('INSERT INTO tracks (id, uploader_id, title, artist, media_key, duration) VALUES ($1,$2,$3,$4,$5,$6)', [id, req.user!.id, d.title, d.artist, key, duration]);
  });
  res.status(201).json({ track: await one(`SELECT ${TRACK} WHERE t.id = $1`, [id]) });
});

tracks.delete('/:id', requireAuth, async (req, res) => {
  const row = await one('DELETE FROM tracks WHERE id = $1 AND (uploader_id = $2 OR $3) RETURNING id', [uuid(req.params.id), req.user!.id, req.user!.is_admin]);
  if (!row) throw new HttpError(404, 'Музыка не найдена');
  await collectGarbage();
  res.json({ ok: true });
});
