import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { copyFile, mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Response } from 'express';
import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';
import { one, pool, q } from '../db.js';

// Три драйвера: S3-совместимое облако (Supabase Storage, Cloudflare R2, AWS S3), база данных или диск сервера.
const s3 = config.s3
  ? new S3Client({
      region: config.s3.region,
      endpoint: config.s3.endpoint,
      forcePathStyle: !!config.s3.endpoint,
      credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
      requestChecksumCalculation: 'WHEN_REQUIRED',
    })
  : null;

const local = (key: string) => path.join(config.storageDir, key);

export async function putFile(key: string, file: string, contentType: string) {
  if (s3) {
    await new Upload({
      client: s3,
      params: { Bucket: config.s3!.bucket, Key: key, Body: createReadStream(file), ContentType: contentType },
    }).done();
  } else if (config.filesInDb) {
    await putInDb(key, file, contentType);
  } else {
    await mkdir(path.dirname(local(key)), { recursive: true });
    await copyFile(file, local(key));
  }
}

/** Копия файла из хранилища на локальный диск (для обработки ffmpeg). */
export async function fetchFile(key: string, dest: string) {
  if (s3) {
    const object = await s3.send(new GetObjectCommand({ Bucket: config.s3!.bucket, Key: key }));
    await pipeline(object.Body as NodeJS.ReadableStream, createWriteStream(dest));
  } else if (config.filesInDb) {
    const handle = await open(dest, 'w');
    try {
      for (let seq = 0; ; seq++) {
        const row = await one<{ data: Buffer }>('SELECT data FROM file_chunks WHERE key = $1 AND seq = $2', [key, seq]);
        if (!row) break;
        await handle.write(row.data);
      }
    } finally {
      await handle.close();
    }
  } else {
    await copyFile(local(key), dest);
  }
}

/** Занятое место в базе; null, если файлы хранятся не в ней. */
export async function databaseUsage() {
  if (!config.filesInDb || s3) return null;
  const row = (await one<{ bytes: number }>('SELECT pg_database_size(current_database())::float8 AS bytes'))!;
  return { used: row.bytes, limit: config.dbLimitMb * 1024 * 1024 };
}

export async function sendFile(res: Response, key: string, download?: string) {
  if (s3) {
    // Временная подписанная ссылка: файлы идут напрямую из облака, бакет остаётся закрытым
    const url = await getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: config.s3!.bucket,
        Key: key,
        ResponseContentDisposition: download ? `attachment; filename="${download}"` : undefined,
      }),
      { expiresIn: 3600 },
    );
    res.set('Cache-Control', 'private, max-age=300').redirect(302, url);
    return;
  }
  if (download) res.attachment(download);
  if (config.filesInDb) return sendFromDb(res, key);
  res.set('Cache-Control', 'private, max-age=3600');
  res.sendFile(local(key), (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
}

/** Удаляет из хранилища файлы, чьи записи были удалены из базы. */
export async function collectGarbage() {
  const rows = await q<{ key: string }>('SELECT key FROM file_garbage LIMIT 500');
  for (const { key } of rows) {
    try {
      if (s3) await s3.send(new DeleteObjectCommand({ Bucket: config.s3!.bucket, Key: key }));
      else if (config.filesInDb) await q('DELETE FROM file_blobs WHERE key = $1', [key]);
      else await rm(local(key), { force: true });
      await q('DELETE FROM file_garbage WHERE key = $1', [key]);
    } catch (e) {
      console.error('storage delete failed', key, e);
    }
  }
}

const CHUNK = 512 * 1024;

async function putInDb(key: string, file: string, mime: string) {
  const client = await pool.connect();
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    await client.query('BEGIN');
    await client.query('INSERT INTO file_blobs VALUES ($1,$2,$3)', [key, mime, size]);
    const buffer = Buffer.alloc(CHUNK);
    for (let seq = 0; seq * CHUNK < size; seq++) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK, seq * CHUNK);
      await client.query('INSERT INTO file_chunks VALUES ($1,$2,$3)', [key, seq, buffer.subarray(0, bytesRead)]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
    await handle.close();
  }
}

/** Отдаёт файл из базы по частям; поддерживает Range, без него видео не играет на iPhone. */
async function sendFromDb(res: Response, key: string) {
  const file = await one('SELECT mime, size::int AS size FROM file_blobs WHERE key = $1', [key]);
  if (!file) return void res.status(404).end();
  const range = res.req.range(file.size);
  let start = 0;
  let end = file.size - 1;
  if (range === -1) return void res.status(416).set('Content-Range', `bytes */${file.size}`).end();
  if (Array.isArray(range) && range.type === 'bytes') {
    ({ start, end } = range[0]);
    res.status(206).set('Content-Range', `bytes ${start}-${end}/${file.size}`);
  }
  res.set({ 'Content-Type': file.mime, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' });
  for (let seq = Math.floor(start / CHUNK); seq * CHUNK <= end && !res.destroyed; seq++) {
    const row = await one<{ data: Buffer }>('SELECT data FROM file_chunks WHERE key = $1 AND seq = $2', [key, seq]);
    if (!row) return void res.destroy();
    const part = row.data.subarray(Math.max(0, start - seq * CHUNK), end - seq * CHUNK + 1);
    if (!res.write(part)) await new Promise<void>((done) => {
      const next = () => { res.off('drain', next).off('close', next); done(); };
      res.once('drain', next).once('close', next);
    });
  }
  res.end();
}
