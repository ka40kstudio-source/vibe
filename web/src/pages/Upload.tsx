import { CloudUpload, Hash, ImagePlus, Music2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader, Toggle, useLoad } from '../components/ui';
import { uploadForm } from '../lib/api';
import { mmss } from '../lib/format';
import { useStore } from '../lib/store';
import type { Tag, Track, Video } from '../lib/types';

export function Upload() {
  const { toast, fail, maxVideoMb } = useStore();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [duration, setDuration] = useState(0);
  const [coverTime, setCoverTime] = useState(0);
  const [cover, setCover] = useState<{ file: File; url: string } | null>(null);
  const [description, setDescription] = useState('');
  const [music, setMusic] = useState('');
  const [trackId, setTrackId] = useState(useSearchParams()[0].get('track') ?? '');
  const tracks = useLoad<{ tracks: Track[] }>('/tracks').data?.tracks;
  const [visibility, setVisibility] = useState('public');
  const [comments, setComments] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const scrub = useRef<HTMLVideoElement>(null);
  const request = useRef<{ abort: () => void }>(null);
  const tags = useLoad<{ tags: Tag[] }>('/discover').data?.tags.slice(0, 8);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => () => request.current?.abort(), []);

  function pick(f: File | undefined) {
    if (!f) return;
    if (!/\.(mp4|webm)$/i.test(f.name) && !['video/mp4', 'video/webm'].includes(f.type)) return toast('Поддерживаются только MP4 и WebM', 'error');
    if (f.size > maxVideoMb * 1024 * 1024) return toast(`Файл больше ${maxVideoMb} МБ`, 'error');
    setFile(f); setUrl(URL.createObjectURL(f)); setDuration(0); setCoverTime(0); setCover(null);
  }
  const reset = () => { setFile(null); setUrl(''); };

  async function publish(e: FormEvent) {
    e.preventDefault();
    if (!file || progress !== null) return;
    const form = new FormData();
    form.append('video', file);
    if (cover) form.append('cover', cover.file);
    for (const [k, v] of Object.entries({ description, music, visibility, allow_comments: String(comments), cover_time: String(coverTime), track_id: trackId })) form.append(k, v);
    setProgress(0);
    const req = uploadForm<{ video: Video }>('/videos', form, setProgress);
    request.current = req;
    try {
      const { video } = await req.promise;
      toast('Видео опубликовано');
      navigate(`/v/${video.id}`, { replace: true });
    } catch (err) { fail(err); setProgress(null); }
  }

  return (
    <div className="page">
      <PageHeader title="Новая публикация" />
      {!file ? (
        <label className={`dropzone ${drag ? 'drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}>
          <CloudUpload size={54} />
          <b>Выберите видео</b>
          <span className="muted">MP4 или WebM, до 3 минут и {maxVideoMb} МБ. Вертикальные и квадратные не обрезаются.</span>
          <span className="btn primary">Выбрать файл</span>
          <input type="file" accept="video/mp4,video/webm,.mp4,.webm" onChange={(e) => pick(e.target.files?.[0])} hidden />
        </label>
      ) : (
        <form className="upload" onSubmit={publish}>
          <div className="upload-preview">
            <video src={url} controls playsInline loop onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 180.5) { toast('Видео длиннее 3 минут', 'error'); reset(); } else setDuration(Number.isFinite(d) ? d : 0);
            }} />
            <button type="button" className="btn small" onClick={reset} disabled={progress !== null}><X size={16} /> Другое видео</button>
          </div>
          <fieldset className="stack" disabled={progress !== null}>
            <label className="field">Описание и хештеги
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={2000} placeholder="Расскажите о видео… #хештеги @друзья" />
              <small className="muted">{description.length}/2000</small>
            </label>
            <div className="chips">
              <button type="button" onClick={() => setDescription((d) => `${d}${d && !d.endsWith(' ') ? ' ' : ''}#`)}><Hash size={14} /> Хештег</button>
              {tags?.map((t) => <button type="button" key={t.tag} onClick={() => setDescription((d) => `${d}${d && !d.endsWith(' ') ? ' ' : ''}#${t.tag} `)}>#{t.tag}</button>)}
            </div>

            <div className="field">Обложка
              <div className="cover-pick">
                <div className="cover-frame">
                  {cover ? <img src={cover.url} alt="Обложка" /> : <video ref={scrub} src={url} muted playsInline preload="auto" onLoadedData={(e) => { e.currentTarget.currentTime = coverTime || 0.01; }} />}
                </div>
                <div className="stack">
                  <span className="muted">{cover ? 'Своё изображение' : `Кадр на ${mmss(coverTime)}`}</span>
                  <input type="range" min={0} max={Math.max(0, duration - 0.1)} step={0.1} value={coverTime} aria-label="Кадр для обложки" disabled={!!cover}
                    onChange={(e) => { const t = Number(e.target.value); setCoverTime(t); if (scrub.current) scrub.current.currentTime = t; }} />
                  <label className="btn small"><ImagePlus size={16} /> Загрузить картинку
                    <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCover({ file: f, url: URL.createObjectURL(f) }); e.target.value = ''; }} />
                  </label>
                  {cover && <button type="button" className="link" onClick={() => setCover(null)}>Вернуть кадр из видео</button>}
                </div>
              </div>
            </div>

            <label className="field">Музыка
              <select value={trackId} onChange={(e) => setTrackId(e.target.value)}>
                <option value="">Оставить звук из видео</option>
                {tracks?.map((t) => <option key={t.id} value={t.id}>{t.title}{t.artist && ` — ${t.artist}`}</option>)}
              </select>
              <small className="muted">{trackId ? 'Звук видео будет заменён этой мелодией' : ''}</small>
            </label>
            {!trackId && (
              <label className="field">Название звука
                <div className="with-icon"><Music2 size={17} /><input value={music} onChange={(e) => setMusic(e.target.value)} maxLength={100} placeholder="Оригинальный звук" /></div>
              </label>
            )}
            <label className="field">Кто может смотреть
              <select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
                <option value="public">Все</option><option value="followers">Только подписчики</option><option value="private">Только я</option>
              </select>
            </label>
            <Toggle label="Разрешить комментарии" checked={comments} onChange={setComments} />
          </fieldset>
          <div className="upload-actions">
            {progress !== null && (
              <div className="upload-progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
                <div className={progress >= 1 ? 'indeterminate' : ''} style={{ width: `${progress * 100}%` }} />
                <span>{progress >= 1 ? 'Обрабатываем видео…' : `Загрузка ${Math.round(progress * 100)}%`}</span>
              </div>
            )}
            {progress !== null && progress < 1 ? (
              <button type="button" className="btn wide" onClick={() => request.current?.abort()}>Отменить</button>
            ) : <button className="btn primary wide" disabled={progress !== null}>Опубликовать</button>}
          </div>
        </form>
      )}
    </div>
  );
}
