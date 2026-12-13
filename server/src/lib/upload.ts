import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import type { Request, Response, NextFunction } from 'express';
import { config } from '../config.js';
import { HttpError } from './http.js';
import { databaseUsage } from './storage.js';

export const upload = multer({
  dest: path.join(os.tmpdir(), 'pulse-uploads'),
  limits: { fileSize: config.maxVideoMb * 1024 * 1024, files: 2, fields: 10, fieldSize: 16 * 1024 },
});
export const uploadLimit = rateLimit({ windowMs: 60 * 60_000, limit: 60, skip: () => !config.rateLimit, message: { error: 'Слишком много загрузок. Попробуйте позже' } });

/** Временная папка для обработки; всё, включая принятые файлы, удаляется после. */
export async function withTemp<T>(files: (Express.Multer.File | undefined)[], fn: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vibe-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
    for (const f of files) if (f) await rm(f.path, { force: true });
  }
}

/** Отказывает до приёма файла, если для него уже нет места. */
export async function hasSpace(req: Request, _res: Response, next: NextFunction) {
  const usage = await databaseUsage();
  if (usage && usage.used + Number(req.get('content-length') ?? 0) > usage.limit) {
    throw new HttpError(507, 'На сервере закончилось место для файлов. Удалите старые видео или подключите облачное хранилище');
  }
  next();
}
