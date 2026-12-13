import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// Тесты идут на отдельной базе, схема в ней создаётся заново
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://vibe:vibe@localhost:5432/vibe_test';
process.env.RATE_LIMIT = 'off';
process.env.ADMIN_EMAIL = 'root@vibe.test';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'vibe-test-'));
if (!process.env.S3_BUCKET) process.env.STORAGE_DIR = path.join(tmp, 'storage');

const { createApp } = await import('../src/app.js');
const { migrate, pool } = await import('../src/db.js');

let base = '';
let server: import('node:http').Server;

function client() {
  const jar = new Map<string, string>();
  return async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const form = body instanceof FormData;
    const res = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: {
        'x-vibe': '1',
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(body && !form ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split('=');
      jar.set(k, v);
    }
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : await res.arrayBuffer() } as { status: number; headers: Headers; data: any };
  };
}

const ff = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
function makeVideo(name: string, seconds: number, size = '360x640', codec = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']) {
  const file = path.join(tmp, name);
  ff('-f', 'lavfi', '-i', `testsrc=size=${size}:rate=10:duration=${seconds}`, ...codec, file);
  return file;
}
function form(file: string, fields: Record<string, string>, field = 'video', type = 'video/mp4') {
  const f = new FormData();
  f.append(field, new Blob([readFileSync(file)], { type }), path.basename(file));
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}

const guest = client(), ann = client(), bob = client(), root = client();
let videoId = '';

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate();
  await migrate(); // повторный запуск безопасен
  server = createApp().listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.end();
});

test('регистрация, вход, уникальность, защита', async () => {
  const reg = (c: typeof ann, username: string, email = `${username}@vibe.test`) =>
    c('POST', '/api/auth/register', { email, password: 'password123', username, display_name: username.toUpperCase() });
  assert.equal((await reg(ann, 'ann')).status, 201);
  assert.equal((await reg(bob, 'bob')).status, 201);
  assert.equal((await reg(root, 'boss', 'root@vibe.test')).data.user.is_admin, true);
  assert.equal((await reg(client(), 'ANN', 'other@vibe.test')).status, 409);
  assert.equal((await reg(client(), 'ann2', 'ann@vibe.test')).status, 409);
  assert.equal((await client()('POST', '/api/auth/login', { login: 'ann', password: 'wrong-pass' })).status, 401);
  assert.equal((await client()('POST', '/api/auth/login', { login: '@ann', password: 'password123' })).status, 200);
  assert.equal((await ann('GET', '/api/auth/me')).data.user.username, 'ann');
  assert.equal((await ann('PATCH', '/api/account/settings', {}, { 'x-vibe': '' })).status, 403, 'CSRF');
  assert.equal((await guest('GET', '/api/messages')).status, 401);
  assert.equal((await ann('GET', '/api/admin/stats')).status, 403);
  const stored = await pool.query(`SELECT password_hash FROM users WHERE username='ann'`);
  assert.match(stored.rows[0].password_hash, /^\$2/);
});

test('восстановление пароля', async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (s: string) => void lines.push(s);
  await guest('POST', '/api/auth/forgot', { email: 'bob@vibe.test' });
  await new Promise((r) => setTimeout(r, 100));
  console.log = log;
  const token = lines.join('').match(/token=([\w-]+)/)![1];
  assert.equal((await guest('POST', '/api/auth/reset', { token, password: 'newpassword1' })).status, 200);
  assert.equal((await guest('POST', '/api/auth/reset', { token, password: 'newpassword2' })).status, 400, 'одноразовая');
  assert.equal((await bob('GET', '/api/auth/me')).data.user, null, 'старые сессии закрыты');
  assert.equal((await bob('POST', '/api/auth/login', { login: 'bob@vibe.test', password: 'newpassword1' })).status, 200);
});

test('публикация: проверка файла, длительности, обложка, теги, квадрат и HEVC', async () => {
  assert.equal((await guest('POST', '/api/videos', form(makeVideo('a.mp4', 2), {}))).status, 401);
  const long = await ann('POST', '/api/videos', form(makeVideo('long.mp4', 182, '64x64'), {}));
  assert.equal(long.status, 400);
  assert.match(long.data.error, /3 минуты/);
  const fake = path.join(tmp, 'fake.mp4');
  execFileSync('sh', ['-c', `printf '#EXTM3U\\nfile:///etc/passwd\\n' > ${fake}`]);
  assert.equal((await ann('POST', '/api/videos', form(fake, {}))).status, 400);

  const ok = await ann('POST', '/api/videos', form(makeVideo('b.mp4', 3), { description: 'Первое видео #Горы #travel @bob', cover_time: '1' }));
  assert.equal(ok.status, 201, ok.data.error);
  videoId = ok.data.video.id;
  assert.equal(ok.data.video.height, 640);
  const tags = await pool.query('SELECT tag FROM video_tags ORDER BY tag');
  assert.deepEqual(tags.rows.map((r) => r.tag), ['travel', 'горы']);

  const square = await ann('POST', '/api/videos', form(makeVideo('s.webm', 2, '480x480', ['-c:v', 'libvpx-vp9']), {}, 'video', 'video/webm'));
  assert.equal(square.status, 201, square.data.error);
  assert.equal(square.data.video.width, 480);
  const hevc = await ann('POST', '/api/videos', form(makeVideo('h.mp4', 2, '360x640', ['-c:v', 'libx265', '-x265-params', 'log-level=error']), { visibility: 'private' }));
  assert.equal(hevc.status, 201, hevc.data.error);
  const row = await pool.query('SELECT video_key FROM videos WHERE id=$1', [hevc.data.video.id]);
  if (!process.env.S3_BUCKET && process.env.STORAGE !== 'db') {
    const codec = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', path.join(process.env.STORAGE_DIR!, row.rows[0].video_key)]).toString().trim();
    assert.equal(codec, 'h264');
  }
  assert.equal((await bob('GET', `/api/videos/${hevc.data.video.id}`)).status, 404, 'приватное скрыто');
  assert.equal((await bob('GET', `/media/video/${hevc.data.video.id}`)).status, 404);

  const media = await guest('GET', `/media/video/${videoId}`, undefined, { range: 'bytes=0-99' });
  assert.ok(media.status === 206 || media.status === 302);
  assert.ok([200, 302].includes((await guest('GET', `/media/cover/${videoId}`)).status));
  if (process.env.STORAGE === 'db') {
    // Части на стыке блоков по 512 КБ должны совпадать с целым файлом
    const noisy = path.join(tmp, 'noise.mp4');
    ff('-f', 'lavfi', '-i', 'nullsrc=s=360x640:r=10:d=3,geq=random(1)*255:128:128', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', noisy);
    const big = (await ann('POST', '/api/videos', form(noisy, {}))).data.video;
    const whole = Buffer.from((await guest('GET', big.url)).data);
    assert.ok(whole.length > 1_100_000);
    const part = await guest('GET', big.url, undefined, { range: 'bytes=524000-1050000' });
    assert.equal(part.status, 206);
    assert.deepEqual(Buffer.from(part.data), whole.subarray(524000, 1050001));
    assert.equal(part.headers.get('content-range'), `bytes 524000-1050000/${whole.length}`);
    assert.deepEqual(Buffer.from((await guest('GET', big.url, undefined, { range: 'bytes=-100' })).data), whole.subarray(-100));
    assert.equal((await guest('GET', big.url, undefined, { range: `bytes=${whole.length}-` })).status, 416);
    await ann('DELETE', `/api/videos/${big.id}`);
    assert.equal((await pool.query('SELECT count(*)::int n FROM file_blobs WHERE size = $1', [whole.length])).rows[0].n, 0);
  }
});

test('лента, взаимодействия, счётчики, уведомления', async () => {
  const feed = await guest('GET', '/api/videos/feed');
  assert.equal(feed.data.videos.length, 2);
  assert.equal((await bob('PUT', `/api/videos/${videoId}/like`)).data.count, 1);
  assert.equal((await bob('PUT', `/api/videos/${videoId}/like`)).data.count, 1, 'повтор не накручивает');
  await bob('PUT', `/api/videos/${videoId}/save`);
  await bob('PUT', `/api/videos/${videoId}/repost`);
  assert.equal((await bob('POST', `/api/videos/${videoId}/view`, { watched: 3 })).data.views, 1);
  assert.equal((await bob('POST', `/api/videos/${videoId}/view`, { watched: 3 })).data.views, 1);
  const c = await bob('POST', `/api/videos/${videoId}/comments`, { body: 'Красота!' });
  assert.equal(c.status, 201);
  const reply = await ann('POST', `/api/videos/${videoId}/comments`, { body: 'Спасибо', reply_to: c.data.comment.id });
  assert.equal(reply.data.comment.parent_id, c.data.comment.id);
  await ann('PUT', `/api/comments/${c.data.comment.id}/like`);
  const list = await bob('GET', `/api/videos/${videoId}/comments`);
  assert.equal(list.data.comments.length, 2);
  assert.equal(list.data.comments[0].likes_count, 1);
  const v = (await bob('GET', `/api/videos/${videoId}`)).data.video;
  assert.deepEqual([v.liked, v.saved, v.reposted, v.likes_count, v.comments_count, v.saves_count, v.reposts_count], [true, true, true, 1, 2, 1, 1]);
  const annN = (await ann('GET', '/api/notifications')).data.notifications.map((n: any) => n.type).sort();
  assert.deepEqual(annN, ['comment', 'like', 'repost']);
  const bobN = (await bob('GET', '/api/notifications')).data.notifications.map((n: any) => n.type).sort();
  assert.deepEqual(bobN, ['mention', 'reply']);
  assert.equal((await bob('GET', '/api/videos/history')).data.videos.length, 1);
  await bob('DELETE', '/api/videos/history');
  assert.equal((await bob('GET', '/api/videos/history')).data.videos.length, 0);
});

test('профили, подписки, приватность, поиск', async () => {
  assert.equal((await bob('PUT', '/api/users/ann/follow')).data.follow_state, 'following');
  let p = (await bob('GET', '/api/users/ann')).data.user;
  assert.deepEqual([p.followers, p.likes, p.can_view], [1, 1, true]);
  assert.equal((await bob('GET', '/api/videos/feed?type=following')).data.videos.length, 2);
  assert.equal((await bob('GET', '/api/users/bob/videos?tab=saved')).data.videos.length, 1);
  assert.equal((await ann('GET', '/api/users/bob/videos?tab=saved')).data.hidden, true);
  assert.equal((await ann('GET', '/api/users/bob/videos?tab=liked')).data.videos.length, 1);
  await bob('PATCH', '/api/account/settings', { show_liked: false });
  assert.equal((await ann('GET', '/api/users/bob/videos?tab=liked')).data.hidden, true);

  await bob('DELETE', '/api/users/ann/follow');
  await ann('PATCH', '/api/account/settings', { is_private: true });
  assert.equal((await guest('GET', `/api/videos/${videoId}`)).status, 404);
  assert.equal((await bob('PUT', '/api/users/ann/follow')).data.follow_state, 'requested');
  const req = (await ann('GET', '/api/notifications')).data.notifications.find((n: any) => n.type === 'follow_request');
  await ann('POST', `/api/account/requests/${req.actor.id}`, { accept: true });
  assert.equal((await bob('GET', `/api/videos/${videoId}`)).status, 200);
  await ann('PATCH', '/api/account/settings', { is_private: false });

  const s = (await guest('GET', `/api/search?q=${encodeURIComponent('#гор')}`)).data;
  assert.equal(s.tags[0].tag, 'горы');
  assert.equal((await guest('GET', '/api/search?q=ann')).data.users.length, 1);
  assert.equal((await guest('GET', '/api/search?q=%25')).data.users.length, 0);
  assert.equal((await guest('GET', `/api/tags/${encodeURIComponent('Горы')}`)).data.videos.length, 1);
  assert.ok((await guest('GET', '/api/discover')).data.creators.length >= 1);
  assert.equal((await ann('PATCH', '/api/account/profile', { display_name: 'Анна', username: 'bob', bio: '' })).status, 409);
  assert.equal((await ann('PATCH', '/api/account/profile', { display_name: 'Анна', username: 'ann', bio: 'Привет' })).status, 200);
  const png = path.join(tmp, 'av.png');
  ff('-f', 'lavfi', '-i', 'color=red:s=500x300', '-frames:v', '1', png);
  const av = await ann('POST', '/api/account/avatar', form(png, {}, 'avatar', 'image/png'));
  assert.ok(av.data.user.avatar, av.data.error);
});

test('сообщения: текст, картинка, видео, доступ, блокировка', async () => {
  // события приходят получателю в реальном времени
  const ac = new AbortController();
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'x-vibe': '1', 'content-type': 'application/json' }, body: JSON.stringify({ login: 'ann', password: 'password123' }) });
  const stream = await fetch(base + '/api/events', { headers: { cookie: login.headers.getSetCookie().find((c) => c.startsWith('sid='))!.split(';')[0] }, signal: ac.signal });
  const reader = stream.body!.getReader();
  await reader.read();

  assert.equal(stream.status, 200);
  assert.equal((await bob('POST', '/api/messages/ann', { body: 'Привет!' })).status, 201);
  let got = '';
  while (!got.includes('event: message')) {
    const chunk = await reader.read();
    assert.ok(!chunk.done, 'поток закрылся');
    got += new TextDecoder().decode(chunk.value);
  }
  ac.abort();

  const png = path.join(tmp, 'av.png');
  const img = await bob('POST', '/api/messages/ann', form(png, {}, 'file', 'image/png'));
  assert.equal(img.data.message.media_type, 'image');
  const vid = await bob('POST', '/api/messages/ann', form(makeVideo('m.mp4', 1), {}, 'file'));
  assert.equal(vid.data.message.media_type, 'video', vid.data.error);
  await bob('POST', '/api/messages/ann', { video_id: videoId });
  assert.equal((await ann('GET', '/api/unread')).data.messages, 4);
  const dialog = (await ann('GET', '/api/messages/bob')).data;
  assert.equal(dialog.messages.length, 4);
  assert.equal(dialog.messages[3].video.id, videoId);
  assert.equal((await ann('GET', '/api/unread')).data.messages, 0);
  assert.equal((await ann('GET', '/api/messages')).data.conversations.length, 1);
  assert.ok([200, 302].includes((await ann('GET', img.data.message.media_url)).status));
  assert.equal((await root('GET', img.data.message.media_url)).status, 404, 'чужая переписка закрыта');

  await ann('PATCH', '/api/account/settings', { allow_messages: 'nobody' });
  assert.equal((await bob('POST', '/api/messages/ann', { body: 'эй' })).status, 403);
  await ann('PATCH', '/api/account/settings', { allow_messages: 'everyone' });
  await ann('PUT', '/api/users/bob/block');
  assert.equal((await bob('GET', '/api/users/ann')).status, 404);
  assert.equal((await bob('GET', `/api/videos/${videoId}`)).status, 404);
  assert.equal((await bob('POST', '/api/messages/ann', { body: 'эй' })).status, 403);
  assert.equal((await ann('GET', '/api/account/blocked')).data.users.length, 1);
  await ann('DELETE', '/api/users/bob/block');
  assert.equal((await bob('GET', `/api/videos/${videoId}`)).status, 200);
});

test('жалобы и админ-панель', async () => {
  assert.equal((await bob('POST', '/api/reports', { target_type: 'video', target_id: videoId, reason: 'spam' })).status, 201);
  const reports = (await root('GET', '/api/admin/reports')).data.reports;
  assert.equal(reports[0].target.author, 'ann');
  const stats = (await root('GET', '/api/admin/stats')).data;
  assert.equal(stats.totals.users, 3);
  assert.equal(stats.days.length, 14);
  await ann('POST', '/api/account/verification');
  const [u] = (await root('GET', '/api/admin/users?filter=requests')).data.users;
  await root('PATCH', `/api/admin/users/${u.id}`, { is_verified: true });
  assert.equal((await guest('GET', '/api/users/ann')).data.user.is_verified, true);
  await root('PATCH', `/api/admin/users/${u.id}`, { is_banned: true });
  assert.equal((await ann('GET', '/api/auth/me')).data.user, null);
  assert.equal((await guest('GET', `/api/videos/${videoId}`)).status, 404);
  await root('PATCH', `/api/admin/users/${u.id}`, { is_banned: false });
  await root('POST', `/api/admin/reports/${reports[0].id}`, { action: 'delete' });
  assert.equal((await guest('GET', `/api/videos/${videoId}`)).status, 404);
  assert.equal((await root('GET', '/api/admin/videos')).data.videos.length, 2);
});

test('удаление аккаунта стирает данные и файлы', async () => {
  await ann('POST', '/api/auth/login', { login: 'ann', password: 'password123' });
  assert.equal((await ann('DELETE', '/api/account', { password: 'nope' })).status, 400);
  assert.equal((await ann('DELETE', '/api/account', { password: 'password123' })).status, 200);
  assert.equal((await guest('GET', '/api/users/ann')).status, 404);
  const left = await pool.query('SELECT (SELECT count(*) FROM videos) v, (SELECT count(*) FROM messages) m, (SELECT count(*) FROM file_garbage) g');
  assert.deepEqual(left.rows[0], { v: '0', m: '0', g: '0' });
  if (!process.env.S3_BUCKET && process.env.STORAGE !== 'db') {
    const files = readdirSync(process.env.STORAGE_DIR!, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    assert.equal(files.length, 0);
  }
  if (process.env.STORAGE === 'db') assert.equal((await pool.query('SELECT count(*)::int n FROM file_blobs')).rows[0].n, 0);
  assert.ok(existsSync(tmp));
});

const ivy = client(), max = client();
const signUp = (c: ReturnType<typeof client>, username: string) =>
  c('POST', '/api/auth/register', { email: `${username}@vibe.test`, password: 'password123', username, display_name: username });

test('истории: публикация, просмотр, права, срок жизни', async () => {
  assert.equal((await signUp(ivy, 'ivy')).status, 201);
  assert.equal((await signUp(max, 'maxim')).status, 201);
  const image = path.join(tmp, 'story.png');
  ff('-f', 'lavfi', '-i', 'color=c=white:size=360x640', '-frames:v', '1', image);
  assert.equal((await guest('GET', '/api/stories')).status, 401);
  assert.equal((await ivy('POST', '/api/stories', form(image, { caption: 'привет' }, 'media', 'image/png'))).status, 201);
  assert.equal((await ivy('POST', '/api/stories', form(makeVideo('s.mp4', 3), {}, 'media'))).status, 201);
  assert.equal((await ivy('POST', '/api/stories', form(makeVideo('long.mp4', 62), {}, 'media'))).status, 400);
  let group = (await max('GET', '/api/stories')).data.groups.find((g: any) => g.author.username === 'ivy');
  assert.equal(group.stories.length, 2);
  assert.equal(group.stories[0].seen, false);
  assert.equal(group.stories[0].views, null);
  const id = group.stories[0].id;
  assert.equal((await max('GET', `/media/story/${id}`)).status, 200);
  await max('POST', `/api/stories/${id}/view`);
  group = (await ivy('GET', '/api/stories')).data.groups[0];
  assert.equal(group.own, true);
  assert.equal(group.stories[0].views, 1);
  assert.equal((await max('DELETE', `/api/stories/${id}`)).status, 404);
  assert.equal((await ivy('DELETE', `/api/stories/${id}`)).status, 200);
  await pool.query('UPDATE stories SET expires_at = now() - interval \'1 minute\'');
  assert.equal((await max('GET', '/api/stories')).data.groups.length, 0);
});

test('музыка: загрузка и наложение на видео', async () => {
  const mp3 = path.join(tmp, 'song.mp3');
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', mp3);
  assert.equal((await ivy('POST', '/api/tracks', form(mp3, {}, 'audio', 'audio/mpeg'))).status, 400);
  assert.equal((await ivy('POST', '/api/tracks', form(makeVideo('noaudio.mp4', 2), { title: 'x' }, 'audio'))).status, 400);
  const made = await ivy('POST', '/api/tracks', form(mp3, { title: 'Ритм', artist: 'Энн' }, 'audio', 'audio/mpeg'));
  assert.equal(made.status, 201);
  const track = made.data.track;
  assert.equal((await guest('GET', `/media/track/${track.id}`)).status, 200);
  assert.equal((await guest('GET', '/api/tracks?q=%D1%80%D0%B8%D1%82')).data.tracks.length, 1);

  const video = await max('POST', '/api/videos', form(makeVideo('m.mp4', 5), { track_id: track.id }));
  assert.equal(video.status, 201);
  assert.equal(video.data.video.music, 'Ритм — Энн');
  const out = path.join(tmp, 'mixed.mp4');
  writeFileSync(out, Buffer.from((await max('GET', video.data.video.url)).data));
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', out]).toString());
  assert.ok(info.streams.some((s: any) => s.codec_type === 'audio'), 'в видео должен появиться звук');
  assert.ok(Math.abs(Number(info.format.duration) - 5) < 0.5, 'длительность как у видео');

  assert.equal((await guest('GET', `/api/tracks/${track.id}`)).data.videos.length, 1);
  assert.equal((await max('DELETE', `/api/tracks/${track.id}`)).status, 404);
  assert.equal((await ivy('DELETE', `/api/tracks/${track.id}`)).status, 200);
  assert.equal((await guest('GET', video.data.video.url.replace('/media/video/', '/api/videos/'))).data.video.track_id, null);
});

test('администратор удаляет пользователя целиком', async () => {
  const eve = client();
  const made = await eve('POST', '/api/auth/register', { email: 'eve@vibe.test', password: 'password123', username: 'eve', display_name: 'Eve' });
  const id = made.data.user.id;
  const video = (await eve('POST', '/api/videos', form(makeVideo('eve.mp4', 2), {}))).data.video;
  await max('PUT', `/api/videos/${video.id}/like`);
  assert.equal((await max('DELETE', `/api/admin/users/${id}`)).status, 403);
  const boss = (await root('GET', '/api/auth/me')).data.user.id;
  assert.equal((await root('DELETE', `/api/admin/users/${boss}`)).status, 400);
  assert.equal((await root('DELETE', `/api/admin/users/${id}`)).status, 200);
  assert.equal((await guest('GET', `/api/videos/${video.id}`)).status, 404);
  assert.equal((await guest('GET', '/api/users/eve')).status, 404);
  assert.equal((await eve('GET', '/api/auth/me')).data.user, null);
});
