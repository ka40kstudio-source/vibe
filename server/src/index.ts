import { createApp } from './app.js';
import { config } from './config.js';
import { migrate, pool, q } from './db.js';
import { mailEnabled } from './lib/mail.js';
import { collectGarbage } from './lib/storage.js';

await migrate();
if (config.adminEmail) await q('UPDATE users SET is_admin = true WHERE email = $1', [config.adminEmail]);

const server = createApp().listen(config.port, () => {
  console.log(`Pulse: http://localhost:${config.port}  (файлы: ${config.s3 ? `S3 «${config.s3.bucket}»` : config.filesInDb ? 'в базе данных' : config.storageDir}; коды на почту: ${mailEnabled ? 'включены' : 'выключены'})`);
});

async function cleanup() {
  await q('DELETE FROM sessions WHERE expires_at < now()');
  await q('DELETE FROM email_codes WHERE expires_at < now()');
  await q('DELETE FROM stories WHERE expires_at < now()');
  await collectGarbage();
}
cleanup().catch(console.error);
setInterval(() => cleanup().catch(console.error), 10 * 60_000).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
    pool.end().finally(() => process.exit(0));
  });
}
