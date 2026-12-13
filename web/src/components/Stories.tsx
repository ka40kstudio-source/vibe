import { Eye, ImagePlus, Plus, Send, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { api, uploadForm } from '../lib/api';
import { ago, num, prefs } from '../lib/format';
import { useStore } from '../lib/store';
import type { StoryGroup } from '../lib/types';
import { Avatar, Sheet, useLoad, Verified } from './ui';

const CHANGED = 'vibe:stories';

/** Ряд кружков с историями. */
export function StoriesBar({ onCreate }: { onCreate: () => void }) {
  const { user } = useStore();
  const { data, reload } = useLoad<{ groups: StoryGroup[] }>(user ? '/stories' : null);
  const [open, setOpen] = useState<number | null>(null);
  const [shown, setShown] = useState<StoryGroup[]>([]);
  useEffect(() => {
    window.addEventListener(CHANGED, reload);
    return () => window.removeEventListener(CHANGED, reload);
  });
  if (!user) return null;
  const groups = data?.groups ?? [];
  const mine = groups.find((g) => g.own);
  const others = groups.filter((g) => !g.own);
  const show = (list: StoryGroup[], i: number) => { setShown(list); setOpen(i); };

  return (
    <div className="stories">
      <div className="story-item">
        <button className={`ring ${mine ? '' : 'none'}`} onClick={() => (mine ? show([mine], 0) : onCreate())} aria-label="Моя история"><Avatar user={user} size={54} /></button>
        <button className="story-add" onClick={onCreate} aria-label="Добавить историю"><Plus size={14} strokeWidth={3} /></button>
        <span>Моя история</span>
      </div>
      {others.map((g, i) => (
        <button className="story-item" key={g.author.id} onClick={() => show(others, i)}>
          <span className={`ring ${g.stories.every((s) => s.seen) ? 'seen' : ''}`}><Avatar user={g.author} size={54} /></span>
          <span>{g.author.username}</span>
        </button>
      ))}
      {open !== null && <StoryViewer groups={shown} start={open} onClose={() => { setOpen(null); reload(); }} />}
    </div>
  );
}

function StoryViewer({ groups, start, onClose }: { groups: StoryGroup[]; start: number; onClose: () => void }) {
  const { user, fail } = useStore();
  const [list, setList] = useState(groups);
  const [pos, setPos] = useState(() => ({ g: start, s: Math.max(0, groups[start].stories.findIndex((x) => !x.seen)) }));
  const [muted, setMuted] = useState(() => prefs.get('muted', false));
  const [held, setHeld] = useState(false);
  const [progress, setProgress] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const group = list[pos.g];
  const story = group?.stories[pos.s];

  const move = (d: 1 | -1) => {
    setProgress(0);
    const s = pos.s + d;
    if (s >= 0 && s < group.stories.length) return setPos({ g: pos.g, s });
    const g = pos.g + d;
    if (g >= list.length) return onClose();
    if (g < 0) return;
    setPos({ g, s: d > 0 ? 0 : list[g].stories.length - 1 });
  };

  useEffect(() => { if (story) api(`/stories/${story.id}/view`, 'POST').catch(() => {}); }, [story?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Фото показывается 6 секунд
  useEffect(() => {
    if (!story || story.kind !== 'image' || held) return;
    const t = setInterval(() => setProgress((p) => p + 0.05 / story.duration), 50);
    return () => clearInterval(t);
  }, [story, held]);
  useEffect(() => { if (progress >= 1 && story?.kind === 'image') move(1); }); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (held) el.pause();
    else el.play().catch(() => { el.muted = true; setMuted(true); el.play().catch(() => {}); });
  }, [held, story?.id]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') move(1);
      if (e.key === 'ArrowLeft') move(-1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (!story) return null;

  async function remove() {
    if (!window.confirm('Удалить эту историю?')) return;
    try {
      await api(`/stories/${story.id}`, 'DELETE');
      const next = list.map((g, i) => (i === pos.g ? { ...g, stories: g.stories.filter((x) => x.id !== story.id) } : g));
      if (!next[pos.g].stories.length) return onClose();
      setList(next);
      setPos({ g: pos.g, s: Math.min(pos.s, next[pos.g].stories.length - 1) });
      setProgress(0);
    } catch (e) { fail(e); }
  }

  return createPortal(
    <div className="story-view">
      <div className="story-stage"
        onPointerDown={() => setHeld(true)} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)} onPointerLeave={() => setHeld(false)}>
        {story.kind === 'image'
          ? <img key={story.id} src={story.url} alt="" />
          : <video key={story.id} ref={video} src={story.url} playsInline autoPlay muted={muted} onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / story.duration)} onEnded={() => move(1)} />}
        <button className="story-zone left" onClick={() => move(-1)} aria-label="Предыдущая" />
        <button className="story-zone right" onClick={() => move(1)} aria-label="Следующая" />
      </div>
      <div className="story-head">
        <div className="story-bars">{group.stories.map((s, i) => <i key={s.id}><b style={{ width: `${i < pos.s ? 100 : i > pos.s ? 0 : Math.min(1, progress) * 100}%` }} /></i>)}</div>
        <div className="story-who">
          <Link to={`/@${group.author.username}`} onClick={onClose}><Avatar user={group.author} size={34} /><b>{group.author.username} <Verified on={group.author.is_verified} /></b></Link>
          <small>{ago(story.created_at)}</small>
          {story.kind === 'video' && <button className="icon-btn glass" onClick={() => setMuted(!muted)} aria-label="Звук">{muted ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>}
          {(group.own || user?.is_admin) && <button className="icon-btn glass" onClick={remove} aria-label="Удалить историю"><Trash2 size={18} /></button>}
          <button className="icon-btn glass" onClick={onClose} aria-label="Закрыть"><X size={20} /></button>
        </div>
      </div>
      <div className="story-foot">
        {story.caption && <p>{story.caption}</p>}
        {group.own ? <span className="story-views"><Eye size={16} /> {num(story.views ?? 0)}</span>
          : <Link className="btn small" to={`/messages/${group.author.username}`} onClick={onClose}><Send size={15} /> Написать</Link>}
      </div>
    </div>,
    document.body,
  );
}

export function StoryComposer({ onClose }: { onClose: () => void }) {
  const { toast, fail } = useStore();
  const [file, setFile] = useState<{ file: File; url: string } | null>(null);
  const [caption, setCaption] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  async function publish(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.append('media', file.file);
    form.append('caption', caption);
    setProgress(0);
    try {
      await uploadForm('/stories', form, setProgress).promise;
      toast('История опубликована на 24 часа');
      window.dispatchEvent(new Event(CHANGED));
      onClose();
    } catch (err) { fail(err); setProgress(null); }
  }

  return (
    <Sheet title="Новая история" onClose={onClose}>
      <form className="sheet-body stack" onSubmit={publish}>
        <label className="story-pick">
          {!file ? <><ImagePlus size={44} /><b>Фото или видео до минуты</b></>
            : file.file.type.startsWith('video') ? <video src={file.url} autoPlay loop muted playsInline /> : <img src={file.url} alt="" />}
          <input type="file" accept="image/*,video/mp4,video/webm" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile({ file: f, url: URL.createObjectURL(f) }); }} />
        </label>
        <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={200} placeholder="Подпись (необязательно)" aria-label="Подпись" />
        <button className="btn primary" disabled={!file || progress !== null}>
          {progress === null ? 'Опубликовать' : progress < 1 ? `Загрузка ${Math.round(progress * 100)}%` : 'Обрабатываем…'}
        </button>
      </form>
    </Sheet>
  );
}
