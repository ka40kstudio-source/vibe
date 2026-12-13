import { Download, Flag, Link2, Pencil, Repeat2, Share2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import type { Conversation, Video } from '../lib/types';
import { Report } from './Report';
import { Avatar, Confirm, Sheet, Toggle, useLoad } from './ui';

export function Share({ video, onClose, onRepost, onDeleted, onEdited }: {
  video: Video; onClose: () => void; onRepost: () => void; onDeleted: () => void; onEdited: (v: Video) => void;
}) {
  const { user, need, toast, fail } = useStore();
  const [view, setView] = useState<'menu' | 'report' | 'delete' | 'edit'>('menu');
  const [sent, setSent] = useState<Set<string>>(new Set());
  const { data } = useLoad<{ conversations: Conversation[] }>(user ? '/messages' : null);
  const own = user?.id === video.author.id;
  const link = `${window.location.origin}/v/${video.id}`;

  async function copy() {
    try { await navigator.clipboard.writeText(link); toast('Ссылка скопирована'); }
    catch { window.prompt('Скопируйте ссылку', link); }
  }
  if (view === 'report') return <Report type="video" id={video.id} onClose={onClose} />;
  if (view === 'delete') return (
    <Confirm title="Удалить видео?" text="Видео, лайки и комментарии будут удалены безвозвратно." action="Удалить"
      onClose={onClose} onConfirm={async () => { await api(`/videos/${video.id}`, 'DELETE'); toast('Видео удалено'); onDeleted(); }} />
  );
  if (view === 'edit') return <Edit video={video} onClose={onClose} onEdited={onEdited} />;

  return (
    <Sheet title="Поделиться" onClose={onClose} className="compact">
      <div className="sheet-body stack">
        {!!data?.conversations.length && (
          <div className="share-people">
            {data.conversations.slice(0, 12).map(({ peer }) => (
              <button key={peer.id} disabled={sent.has(peer.id)} onClick={async () => {
                try { await api(`/messages/${peer.username}`, 'POST', { video_id: video.id }); setSent((s) => new Set(s).add(peer.id)); } catch (e) { fail(e); }
              }}>
                <Avatar user={peer} size={52} />
                <span>{sent.has(peer.id) ? 'Отправлено' : peer.display_name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="actions-list">
          <button onClick={() => { if (need()) { onRepost(); onClose(); } }}><Repeat2 /> {video.reposted ? 'Отменить репост' : 'Репостнуть'}</button>
          <button onClick={copy}><Link2 /> Копировать ссылку</button>
          {'share' in navigator && <button onClick={() => navigator.share({ url: link, title: 'Pulse', text: video.description }).catch(() => {})}><Share2 /> Отправить в другое приложение</button>}
          {user ? <a href={`${video.url}?download=1`} download><Download /> Сохранить на устройство</a> : <button onClick={() => need()}><Download /> Сохранить на устройство</button>}
          {own && <button onClick={() => setView('edit')}><Pencil /> Изменить публикацию</button>}
          {(own || user?.is_admin) && <button className="danger-text" onClick={() => setView('delete')}><Trash2 /> Удалить видео</button>}
          {!own && <button onClick={() => need() && setView('report')}><Flag /> Пожаловаться</button>}
        </div>
      </div>
    </Sheet>
  );
}

function Edit({ video, onClose, onEdited }: { video: Video; onClose: () => void; onEdited: (v: Video) => void }) {
  const { toast, fail } = useStore();
  const [description, setDescription] = useState(video.description);
  const [visibility, setVisibility] = useState(video.visibility);
  const [allow, setAllow] = useState(video.allow_comments);
  return (
    <Sheet title="Изменить публикацию" onClose={onClose} className="compact">
      <form className="sheet-body stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          const r = await api(`/videos/${video.id}`, 'PATCH', { description, visibility, allow_comments: allow });
          onEdited(r.video); toast('Сохранено'); onClose();
        } catch (err) { fail(err); }
      }}>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={2000} aria-label="Описание" />
        <select value={visibility} onChange={(e) => setVisibility(e.target.value as Video['visibility'])} aria-label="Кто может смотреть">
          <option value="public">Все</option><option value="followers">Только подписчики</option><option value="private">Только я</option>
        </select>
        <Toggle label="Комментарии" checked={allow} onChange={setAllow} />
        <button className="btn primary">Сохранить</button>
      </form>
    </Sheet>
  );
}
