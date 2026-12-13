import { existsSync } from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { config } from './config.js';
import { HttpError } from './lib/http.js';
import { account, users } from './routes/users.js';
import { admin } from './routes/admin.js';
import { auth, session } from './routes/auth.js';
import { comments } from './routes/comments.js';
import { media } from './routes/media.js';
import { inbox, messages, search } from './routes/social.js';
import { videos } from './routes/videos.js';
import { stories } from './routes/stories.js';
import { tracks } from './routes/tracks.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  const cloud = config.s3?.endpoint ? new URL(config.s3.endpoint).origin : 'https://*.amazonaws.com';
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:', 'blob:', cloud],
          'media-src': ["'self'", 'blob:', cloud],
          'upgrade-insecure-requests': config.cookieSecure ? [] : null,
        },
      },
      strictTransportSecurity: config.cookieSecure,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.use(compression({ filter: (req: any, res) => !req.originalUrl.startsWith('/media') && !req.originalUrl.startsWith('/api/events') && compression.filter(req, res) }));
  app.use(cookieParser());
  app.use(express.json({ limit: '64kb' }));

  // Защита от CSRF: изменяющие запросы обязаны нести заголовок, который чужой сайт отправить не может
  app.use('/api', (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-vibe') !== '1') throw new HttpError(403, 'Запрос отклонён');
    next();
  });

  app.get('/health', (_req, res) => void res.send('ok'));
  app.use(['/api', '/media'], session);
  app.use('/media', media);
  app.use('/api/auth', auth);
  app.use('/api/videos', videos);
  app.use('/api/stories', stories);
  app.use('/api/tracks', tracks);
  app.use('/api/users', users);
  app.use('/api/account', account);
  app.use('/api/messages', messages);
  app.use('/api/admin', admin);
  app.use('/api', comments, search, inbox);
  app.use('/api', () => { throw new HttpError(404, 'Не найдено'); });

  const web = path.resolve('dist/web');
  if (existsSync(web)) {
    app.use('/assets', express.static(path.join(web, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(web));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (res.headersSent) return void res.end();
    if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof multer.MulterError) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? `Файл больше ${config.maxVideoMb} МБ` : 'Не удалось принять файл';
      return void res.status(400).json({ error: message });
    }
    if (err?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'Некорректный запрос' });
    console.error(err);
    res.status(500).json({ error: 'Что-то пошло не так. Попробуйте ещё раз' });
  };
  app.use(onError);
  return app;
}
