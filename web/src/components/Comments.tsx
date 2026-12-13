import { Flag, Heart, MessageCircle, Send, Trash2, X } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { ago, num } from '../lib/format';
import { useStore } from '../lib/store';
import type { Comment, Video } from '../lib/types';
import { Report } from './Report';
import { Avatar, Empty, LoadError, RichText, Sheet, Spinner, useLoad, Verified } from './ui';
import { Link } from 'react-router-dom';

export function Comments({ video, onClose, onCount }: { video: Video; onClose: () => void; onCount: (n: number) => void }) {
  const { user, need, fail } = useStore();
  const { data, error, reload, setData } = useLoad<{ comments: Comment[] }>(`/videos/${video.id}/comments`);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Comment | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [report, setReport] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = data?.comments ?? [];
  const canWrite = video.allow_comments || user?.id === video.author.id;

  const patch = (next: Comment[]) => { setData(() => ({ comments: next })); onCount(next.length); };

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!need() || !text.trim() || busy) return;
    setBusy(true);
    try {
      const { comment } = await api(`/videos/${video.id}/comments`, 'POST', { body: text, reply_to: reply?.id });
      patch([...list, comment]);
      if (comment.parent_id) setOpen((s) => new Set(s).add(comment.parent_id));
      setText('');
      setReply(null);
    } catch (err) { fail(err); }
    setBusy(false);
  }
  async function like(c: Comment) {
    if (!need()) return;
    const flip = (l: Comment[]) => l.map((x) => (x.id === c.id ? { ...x, liked: !x.liked, likes_count: x.likes_count + (x.liked ? -1 : 1) } : x));
    setData((d) => ({ comments: flip(d.comments) }));
    try { await api(`/comments/${c.id}/like`, c.liked ? 'DELETE' : 'PUT'); } catch (err) { fail(err); reload(); }
  }
  async function remove(c: Comment) {
    try { await api(`/comments/${c.id}`, 'DELETE'); patch(list.filter((x) => x.id !== c.id && x.parent_id !== c.id)); } catch (err) { fail(err); }
  }

  const item = (c: Comment) => (
    <div className="comment" key={c.id}>
      <Link to={`/@${c.author.username}`}><Avatar user={c.author} size={c.parent_id ? 28 : 36} /></Link>
      <div className="comment-main">
        <Link to={`/@${c.author.username}`} className="comment-author">{c.author.display_name} <Verified on={c.author.is_verified} size={13} />{c.author.id === video.author.id && <em>Автор</em>}</Link>
        <p><RichText text={c.body} /></p>
        <div className="comment-meta">
          <span>{ago(c.created_at)}</span>
          {canWrite && <button onClick={() => { if (!need()) return; setReply(c); setText(c.parent_id ? `@${c.author.username} ` : ''); input.current?.focus(); }}>Ответить</button>}
          {user && (c.author.id === user.id || video.author.id === user.id || user.is_admin) && <button onClick={() => remove(c)} aria-label="Удалить"><Trash2 size={13} /></button>}
          {user && c.author.id !== user.id && <button onClick={() => setReport(c.id)} aria-label="Пожаловаться"><Flag size={13} /></button>}
        </div>
      </div>
      <button className={`comment-like ${c.liked ? 'on' : ''}`} onClick={() => like(c)} aria-label="Нравится">
        <Heart size={16} fill={c.liked ? 'currentColor' : 'none'} />
        <span>{c.likes_count > 0 && num(c.likes_count)}</span>
      </button>
    </div>
  );

  return (
    <Sheet title={`Комментарии${list.length ? ` · ${list.length}` : ''}`} onClose={onClose} className="comments-sheet">
      <div className="sheet-body">
        {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : !list.length ? (
          <Empty icon={<MessageCircle />} title="Пока нет комментариев" text={canWrite ? 'Напишите первым' : undefined} />
        ) : (
          list.filter((c) => !c.parent_id).map((c) => {
            const replies = list.filter((r) => r.parent_id === c.id);
            return (
              <div key={c.id}>
                {item(c)}
                {replies.length > 0 && (
                  <div className="replies">
                    {open.has(c.id) && replies.map(item)}
                    <button className="more" onClick={() => setOpen((s) => { const n = new Set(s); if (!n.delete(c.id)) n.add(c.id); return n; })}>
                      {open.has(c.id) ? 'Скрыть ответы' : `Показать ответы (${replies.length})`}
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
      {canWrite ? (
        <form className="composer" onSubmit={send}>
          {reply && <div className="replying">Ответ для @{reply.author.username}<button type="button" onClick={() => { setReply(null); setText(''); }} aria-label="Отменить ответ"><X size={14} /></button></div>}
          <div className="composer-row">
            <input ref={input} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={user ? 'Добавьте комментарий…' : 'Войдите, чтобы комментировать'} onFocus={() => !user && need()} />
            <button className="send" disabled={!text.trim() || busy} aria-label="Отправить"><Send size={18} /></button>
          </div>
        </form>
      ) : <div className="composer muted center-text">Автор отключил комментарии</div>}
      {report && <Report type="comment" id={report} onClose={() => setReport(null)} />}
    </Sheet>
  );
}
