import { Music2, Pause, Play, Plus, Search, Trash2, Video as VideoIcon } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Confirm, Empty, LoadError, PageHeader, Sheet, Spinner, useLoad } from '../components/ui';
import { VideoGrid } from '../components/VideoGrid';
import { uploadForm, api } from '../lib/api';
import { mmss, num } from '../lib/format';
import { useStore } from '../lib/store';
import type { Track, Video } from '../lib/types';

/** Один проигрыватель на страницу: включение новой мелодии останавливает прежнюю. */
function usePlayer() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  return {
    playing,
    toggle(t: Track) {
      const el = (audio.current ??= new Audio());
      if (playing === t.id) { el.pause(); return setPlaying(null); }
      el.src = t.url;
      el.onended = () => setPlaying(null);
      el.play().catch(() => setPlaying(null));
      setPlaying(t.id);
    },
  };
}

function TrackRow({ track, playing, onPlay, onDelete }: { track: Track; playing: boolean; onPlay: () => void; onDelete: () => void }) {
  const { user } = useStore();
  return (
    <div className={`track ${playing ? 'playing' : ''}`}>
      <button className="disc" onClick={onPlay} aria-label={playing ? 'Пауза' : 'Слушать'}>{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</button>
      <Link to={`/music/${track.id}`} className="row-main">
        <b className="one-line">{track.title}</b>
        <span className="muted one-line">{track.artist || `@${track.uploader}`} · {mmss(track.duration)} · видео: {num(track.uses)}</span>
      </Link>
      {(user?.id === track.uploader_id || user?.is_admin) && <button className="icon-btn" onClick={onDelete} aria-label="Удалить музыку"><Trash2 size={18} /></button>}
      <Link className="btn small primary" to={`/upload?track=${track.id}`}><VideoIcon size={15} /> Снять</Link>
    </div>
  );
}

export function Music() {
  const { need } = useStore();
  const [params, setParams] = useSearchParams();
  const [term, setTerm] = useState('');
  const [sort, setSort] = useState('top');
  const { data, error, reload } = useLoad<{ tracks: Track[] }>(`/tracks?sort=${sort}&q=${encodeURIComponent(term)}`);
  const [doomed, setDoomed] = useState<Track | null>(null);
  const player = usePlayer();
  const adding = params.has('add');

  return (
    <div className="page narrow">
      <PageHeader title="Музыка">
        <button className="icon-btn" onClick={() => need() && setParams({ add: '1' })} aria-label="Добавить музыку"><Plus /></button>
      </PageHeader>
      <div className="search-bar">
        <Search size={18} />
        <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Название или исполнитель" aria-label="Поиск музыки" />
      </div>
      <div className="chips">
        {[['top', 'Популярное'], ['new', 'Новое']].map(([k, l]) => <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{l}</button>)}
      </div>
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : !data.tracks.length ? (
        <Empty icon={<Music2 />} title={term ? 'Ничего не найдено' : 'Здесь пока нет музыки'} text={term ? undefined : 'Добавьте первую мелодию'}>
          {!term && <button className="btn primary" onClick={() => need() && setParams({ add: '1' })}><Plus size={18} /> Добавить музыку</button>}
        </Empty>
      ) : data.tracks.map((t) => <TrackRow key={t.id} track={t} playing={player.playing === t.id} onPlay={() => player.toggle(t)} onDelete={() => setDoomed(t)} />)}
      {adding && <AddTrack onClose={() => setParams({}, { replace: true })} onDone={reload} />}
      {doomed && <Confirm title="Удалить музыку?" text={`«${doomed.title}» исчезнет из раздела. В готовых видео звук останется.`} action="Удалить"
        onClose={() => setDoomed(null)} onConfirm={async () => { await api(`/tracks/${doomed.id}`, 'DELETE'); reload(); }} />}
    </div>
  );
}

function AddTrack({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { user, toast, fail } = useStore();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!file) return toast('Выберите аудиофайл', 'error');
    const form = new FormData();
    form.append('audio', file);
    form.append('title', title);
    form.append('artist', artist);
    setBusy(true);
    try { await uploadForm('/tracks', form, () => {}).promise; toast('Музыка добавлена'); onDone(); onClose(); } catch (err) { fail(err); setBusy(false); }
  }

  return (
    <Sheet title="Добавить музыку" onClose={onClose} className="compact">
      <form className="sheet-body stack" onSubmit={send}>
        <label className="btn">
          <Music2 size={17} /> {file ? file.name.slice(0, 32) : 'Выбрать файл (до 15 МБ)'}
          <input type="file" accept="audio/*" hidden onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 80));
          }} />
        </label>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Название" aria-label="Название" required />
        <input value={artist} onChange={(e) => setArtist(e.target.value)} maxLength={80} placeholder="Исполнитель" aria-label="Исполнитель" />
        <small className="muted">Загружайте только ту музыку, на которую у вас есть права.</small>
        <button className="btn primary" disabled={busy}>{busy ? 'Загружаем…' : 'Добавить'}</button>
      </form>
    </Sheet>
  );
}

export function TrackPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad<{ track: Track; videos: Video[] }>(`/tracks/${id}`);
  const [doomed, setDoomed] = useState(false);
  const player = usePlayer();
  if (error) return <div className="page"><PageHeader title="Музыка" /><LoadError error={error} retry={reload} /></div>;
  if (!data) return <div className="page"><Spinner /></div>;
  return (
    <div className="page">
      <PageHeader title="Музыка" />
      <TrackRow track={data.track} playing={player.playing === data.track.id} onPlay={() => player.toggle(data.track)} onDelete={() => setDoomed(true)} />
      {data.videos.length ? <VideoGrid videos={data.videos} /> : <Empty icon={<VideoIcon />} title="Пока нет видео с этой музыкой" />}
      {doomed && <Confirm title="Удалить музыку?" text="В готовых видео звук останется." action="Удалить"
        onClose={() => setDoomed(false)} onConfirm={async () => { await api(`/tracks/${data.track.id}`, 'DELETE'); navigate('/music', { replace: true }); }} />}
    </div>
  );
}
