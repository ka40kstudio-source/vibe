import type { Response } from 'express';
import { one, q } from '../db.js';

// Server-Sent Events: мгновенные сообщения и уведомления (один экземпляр сервера)
const clients = new Map<string, Set<Response>>();

export function subscribe(userId: string, res: Response) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  let set = clients.get(userId);
  if (!set) clients.set(userId, (set = new Set()));
  set.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  res.on('close', () => {
    clearInterval(ping);
    set.delete(res);
    if (!set.size) clients.delete(userId);
  });
}
export function push(userId: string, event: string, data: unknown = {}) {
  for (const res of clients.get(userId) ?? []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
export function disconnect(userId: string) {
  for (const res of clients.get(userId) ?? []) res.end();
}

type Type = 'follow_accept' | 'follow' | 'follow_request' | 'like' | 'comment' | 'reply' | 'mention' | 'repost' | 'message';
const SETTING: Record<Type, string> = {
  follow: 'follows', follow_request: 'follows', follow_accept: 'follows', like: 'likes', repost: 'likes',
  comment: 'comments', reply: 'comments', mention: 'mentions', message: 'messages',
};

export async function notify(userId: string, actorId: string, type: Type, videoId: string | null = null, commentId: string | null = null) {
  if (userId === actorId) return;
  const ok = await one(
    `SELECT 1 FROM users u WHERE u.id = $1 AND COALESCE((u.notify->>$3)::boolean, true)
      AND NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1))`,
    [userId, actorId, SETTING[type]],
  );
  if (!ok) return;
  // Повторные лайки, подписки и сообщения не плодят дубликаты
  if (type !== 'comment' && type !== 'reply' && type !== 'mention') {
    await q('DELETE FROM notifications WHERE user_id=$1 AND actor_id=$2 AND type=$3 AND video_id IS NOT DISTINCT FROM $4', [userId, actorId, type, videoId]);
  }
  await q('INSERT INTO notifications (user_id, actor_id, type, video_id, comment_id) VALUES ($1,$2,$3,$4,$5)', [userId, actorId, type, videoId, commentId]);
  push(userId, 'notification', { type });
}

export async function notifyMentions(text: string, actorId: string, videoId: string, commentId: string | null, skip: string[] = []) {
  const names = [...new Set([...text.matchAll(/@([a-zA-Z0-9_.]{3,24})/g)].map((m) => m[1].replace(/\.+$/, '')))].slice(0, 10);
  if (!names.length) return;
  const users = await q<{ id: string }>(
    `SELECT u.id FROM users u, videos v WHERE v.id = $2 AND u.username = ANY($1::citext[]) AND can_view(u.id, v.author_id, v.visibility)`,
    [names, videoId],
  );
  for (const u of users) if (!skip.includes(u.id)) await notify(u.id, actorId, 'mention', videoId, commentId);
}
