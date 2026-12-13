import { Check, CheckCheck, ImagePlus, Loader2, Send } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Avatar, LoadError, PageHeader, Spinner, useLoad, Verified } from '../components/ui';
import { api, uploadForm } from '../lib/api';
import { clock, dayLabel } from '../lib/format';
import { useStore } from '../lib/store';
import type { Message, UserCard } from '../lib/types';
import { useLive } from './Inbox';

type Dialog = { peer: UserCard & { can_send: boolean }; messages: Message[] };

export function Chat() {
  const { name = '' } = useParams();
  const { user, fail, refreshUnread } = useStore();
  const { data, error, reload } = useLoad<Dialog>(`/messages/${name}`);
  const [older, setOlder] = useState<Message[]>([]);
  const [end, setEnd] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const recent = data?.messages ?? [];
  const messages = [...older.filter((m) => !recent.some((r) => r.id === m.id)), ...recent];
  const lastId = recent.at(-1)?.id;

  useLive('message', (d) => d.from.toLowerCase() === name.toLowerCase() && reload());
  useLive('read', reload);
  useEffect(() => { if (data) refreshUnread(); }, [data, refreshUnread]);
  useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [lastId]);

  async function loadOlder() {
    const first = messages[0];
    if (!first) return;
    try {
      const r = await api<Dialog>(`/messages/${name}?before=${encodeURIComponent(first.created_at)}`);
      if (r.messages.length < 60) setEnd(true);
      setOlder((o) => [...r.messages, ...o]);
    } catch (e) { fail(e); }
  }

  async function send(e?: FormEvent, file?: File) {
    e?.preventDefault();
    const body = text.trim();
    if ((!body && !file) || sending !== null) return;
    setSending(0);
    try {
      if (file) {
        const form = new FormData();
        form.append('file', file);
        await uploadForm(`/messages/${name}`, form, setSending).promise;
      } else {
        await api(`/messages/${name}`, 'POST', { body });
        setText('');
      }
      reload();
    } catch (err) { fail(err); }
    setSending(null);
  }

  const peer = data?.peer;
  return (
    <div className="chat">
      <PageHeader title={peer ? <Link to={`/@${peer.username}`} className="chat-peer"><Avatar user={peer} size={34} /> {peer.display_name} <Verified on={peer.is_verified} /></Link> : `@${name}`} />
      <div className="chat-scroll" ref={scroller}>
        {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : (
          <>
            {recent.length >= 60 && !end && <button className="link" onClick={loadOlder}>Показать предыдущие</button>}
            {!messages.length && <p className="muted center-text">Начните диалог с @{peer!.username}</p>}
            {messages.map((m, i) => {
              const mine = m.sender_id === user?.id;
              const day = dayLabel(m.created_at);
              return (
                <div key={m.id} className="msg-wrap">
                  {(i === 0 || dayLabel(messages[i - 1].created_at) !== day) && <div className="day">{day}</div>}
                  <div className={`msg ${mine ? 'mine' : ''}`}>
                    {m.media_type === 'image' && <a href={m.media_url!} target="_blank" rel="noreferrer"><img src={m.media_url!} alt="Фото" loading="lazy" /></a>}
                    {m.media_type === 'video' && <video src={m.media_url!} controls playsInline preload="metadata" />}
                    {m.video_id && (m.video ? (
                      <Link to={`/v/${m.video.id}`} className="shared"><img src={m.video.cover} alt="" loading="lazy" /><span>@{m.video.author.username}</span></Link>
                    ) : <span className="muted">Видео недоступно</span>)}
                    {!m.video_id && !m.media_type && !m.body && <span className="muted">Видео удалено</span>}
                    {m.body && <p>{m.body}</p>}
                    <time>{clock(m.created_at)} {mine && (m.read_at ? <CheckCheck size={14} aria-label="Прочитано" /> : <Check size={14} aria-label="Отправлено" />)}</time>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
      {peer && (peer.can_send ? (
        <form className="composer" onSubmit={send}>
          {sending !== null && sending > 0 && <div className="replying">{sending >= 1 ? 'Обрабатываем…' : `Отправка ${Math.round(sending * 100)}%`}</div>}
          <div className="composer-row">
            <label className="icon-btn" aria-label="Фото или видео" title="Фото или видео"><ImagePlus />
              <input type="file" hidden accept="image/*,video/mp4,video/webm" onChange={(e) => { const f = e.target.files?.[0]; if (f) send(undefined, f); e.target.value = ''; }} />
            </label>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Сообщение…" maxLength={2000} />
            <button className="send" disabled={!text.trim() || sending !== null} aria-label="Отправить">{sending !== null ? <Loader2 className="spin" size={18} /> : <Send size={18} />}</button>
          </div>
        </form>
      ) : <div className="composer muted center-text">Отправка сообщений этому пользователю недоступна</div>)}
    </div>
  );
}
