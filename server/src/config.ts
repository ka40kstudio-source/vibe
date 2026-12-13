import path from 'node:path';
const env = process.env;
export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://vibe:vibe@localhost:5432/vibe',
  databaseSsl: env.DATABASE_SSL === 'true',
  appUrl: env.APP_URL ?? env.RENDER_EXTERNAL_URL ?? 'http://localhost:5173',
  production: env.NODE_ENV === 'production',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
  adminEmail: env.ADMIN_EMAIL?.toLowerCase(),
  storageDir: path.resolve(env.STORAGE_DIR ?? 'data/storage'),
  // Файлы в самой базе: для пробного размещения, где нет ни диска, ни облака
  filesInDb: env.STORAGE === 'db',
  maxVideoMb: Number(env.MAX_VIDEO_MB ?? 200),
  maxDurationSec: 180,
  s3: env.S3_BUCKET
    ? {
        bucket: env.S3_BUCKET,
        region: env.S3_REGION ?? 'auto',
        endpoint: env.S3_ENDPOINT,
        accessKeyId: env.S3_ACCESS_KEY_ID!,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
      }
    : null,
  smtpUrl: env.SMTP_URL,
  mailFrom: env.MAIL_FROM ?? 'Vibe <no-reply@vibe.local>',
  rateLimit: env.RATE_LIMIT !== 'off',
};
