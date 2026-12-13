import { AtSign, Bell, Heart, MessageCircle, Repeat2, Send, UserPlus } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, Empty, FollowButton, LoadError, PageHeader, Spinner, useLoad, Verified } from '../components/ui';
import { api } from '../lib/api';
import { ago } from '../lib/format';
import { useStore } from '../lib/store';
import type { Conversation, Notice } from '../lib/types';

export function useLive(event: string, fn: (detail: any) => void) {
  useEffect(() => {
    const h = (e: Event) => fn((e as CustomEvent).detail);
    window.addEventListener(`vibe:${event}`, h);
    return () => window.removeEventListener(`vibe:${event}`, h);
  });
}

export function Inbox({ tab }: { tab: 'notifications' | 'messages' }) {
  const { unread } = useStore();
  return (
    <div className="page">
      <PageHeader title="Входящие" back={false} />
      <div className="tabs text">
        <Link className={tab === 'notifications' ? 'on' : ''} to="/notifications" replace>Уведомления {unread.notifications > 0 && <em>{unread.notifications}</em>}</Link>
        <Link className={tab === 'messages' ? 'on' : ''} to="/messages" replace>Сообщения {unread.messages > 0 && <em>{unread.messages}</em>}</Link>
      </div>
      {tab === 'notifications' ? <Notifications /> : <Conversations />}
    </div>
  );
}

const KIND = {
  follow: [UserPlus, 'подписался(-ась) на вас'], follow_request: [UserPlus, 'хочет подписаться на вас'], follow_accept: [UserPlus, 'принял(а) вашу заявку'],
  like: [Heart, 'оценил(а) ваше видео'], comment: [MessageCircle, 'прокомментировал(а)'], reply: [MessageCircle, 'ответил(а) на комментарий'],
  mention: [AtSign, 'упомянул(а) вас'], repost: [Repeat2, 'сделал(а) репост вашего видео'], message: [Send, 'отправил(а) вам сообщение'],
} as const;

function Notifications() {
  const { refreshUnread, fail } = useStore();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad<{ notifications: Notice[] }>('/notifications');
  useLive('notification', reload);

  // Открытие центра уведомлений помечает их прочитанными
  useEffect(() => { if (data) api('/notifications/read', 'POST').then(refreshUnread).catch(() => {}); }, [data, refreshUnread]);

  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Spinner />;
  if (!data.notifications.length) return <Empty icon={<Bell />} title="Уведомлений пока нет" text="Здесь появятся подписчики, лайки, комментарии и упоминания" />;

  const answer = async (id: string, accept: boolean) => { try { await api(`/account/requests/${id}`, 'POST', { accept }); reload(); } catch (e) { fail(e); } };
  return (
    <>
      {data.notifications.map((n) => {
        const [Icon, text] = KIND[n.type];
        const target = n.type === 'message' ? `/messages/${n.actor.username}` : n.video_id ? `/v/${n.video_id}` : `/@${n.actor.username}`;
        return (
          <div key={n.id} className={`row notice ${n.read_at ? '' : 'unread'}`} onClick={() => navigate(target)} role="link" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && navigate(target)}>
            <Link to={`/@${n.actor.username}`} className="notice-avatar" onClick={(e) => e.stopPropagation()}>
              <Avatar user={n.actor} size={48} /><span className={`kind ${n.type}`}><Icon size={11} strokeWidth={3} /></span>
            </Link>
            <div className="row-main">
              <b>{n.actor.display_name} <Verified on={n.actor.is_verified} /></b>
              <span>{text}{n.comment && <>: «{n.comment}»</>} <span className="muted">· {ago(n.created_at)}</span></span>
              {n.type === 'follow_request' && (
                <div className="inline-actions" onClick={(e) => e.stopPropagation()}>
                  <button className="btn primary small" onClick={() => answer(n.actor.id, true)}>Принять</button>
                  <button className="btn small" onClick={() => answer(n.actor.id, false)}>Отклонить</button>
                </div>
              )}
            </div>
            {n.cover ? <img className="notice-cover" src={n.cover} alt="" loading="lazy" /> : n.type === 'follow' && <FollowBack username={n.actor.username} />}
          </div>
        );
      })}
    </>
  );
}

function FollowBack({ username }: { username: string }) {
  const { data, setData } = useLoad<{ user: { follow_state: any } }>(`/users/${username}`);
  if (!data) return null;
  return <FollowButton small username={username} state={data.user.follow_state} onChange={(follow_state) => setData(() => ({ user: { follow_state } }))} />;
}

function Conversations() {
  const { user } = useStore();
  const { data, error, reload } = useLoad<{ conversations: Conversation[] }>('/messages');
  useLive('message', reload);
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Spinner />;
  if (!data.conversations.length) return (
    <Empty icon={<Send />} title="Нет диалогов" text="Откройте профиль человека и нажмите «Сообщение»"><Link to="/search" className="btn primary">Найти людей</Link></Empty>
  );
  return (
    <>
      {data.conversations.map((c) => (
        <Link key={c.peer.id} to={`/messages/${c.peer.username}`} className={`row ${c.unread ? 'unread' : ''}`}>
          <Avatar user={c.peer} size={52} />
          <div className="row-main">
            <b>{c.peer.display_name} <Verified on={c.peer.is_verified} /></b>
            <span className="muted one-line">{c.sender_id === user?.id && 'Вы: '}{c.body || (c.media_type === 'image' ? 'Фото' : c.media_type === 'video' || c.video_id ? 'Видео' : 'Сообщение')} · {ago(c.created_at)}</span>
          </div>
          {c.unread > 0 && <em className="badge">{c.unread}</em>}
        </Link>
      ))}
    </>
  );
}
