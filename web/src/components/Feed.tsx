import { Bookmark, Check, Eye, Heart, MessageCircle, Music2, Pause, Play, Plus, Repeat2, Share2, Volume2, VolumeX, ChevronUp, ChevronDown } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { num, prefs } from '../lib/format';
import { useStore } from '../lib/store';
import type { FollowState, Video } from '../lib/types';
import { Comments } from './Comments';
import { Share } from './Share';
import { Avatar, RichText, Verified } from './ui';

interface Sound { muted: boolean; volume: number }
type Patch = (id: string, p: Partial<Video>) => void;

/** Вертикальная лента. Воспроизводится только активный ролик, соседние подгружаются заранее. */
export function Feed({ videos, setVideos, initialIndex = 0, onNearEnd, onIndex }: {
  videos: Video[];
  setVideos: (fn: (v: Video[]) => Video[]) => void;
  initialIndex?: number;
  onNearEnd?: () => void;
  onIndex?: (i: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(initialIndex);
  // Звук включён сразу. Выключенным он остаётся, только если человек сам его выключил
  const [chosen, setChosen] = useState<Sound>(() => ({ muted: prefs.get('muted', false), volume: prefs.get('volume', 1) }));
  // Браузер может запретить звук до первого касания — тогда играем без звука и включаем при касании
  const [blocked, setBlocked] = useState(false);
  const sound = useMemo(() => ({ volume: chosen.volume, muted: chosen.muted || blocked }), [chosen, blocked]);
  const [comments, setComments] = useState<string | null>(null);
  const [share, setShare] = useState<string | null>(null);

  useEffect(() => {
    const el = scroller.current!;
    el.scrollTop = initialIndex * el.clientHeight;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Активным становится ролик, занимающий больше половины экрана
  useEffect(() => {
    const root = scroller.current!;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(Number((e.target as HTMLElement).dataset.index))),
      { root, threshold: 0.6 },
    );
    root.querySelectorAll('.slide').forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [videos.length]);

  useEffect(() => {
    onIndex?.(active);
    if (active >= videos.length - 3) onNearEnd?.();
  }, [active, videos.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback((d: number) => {
    const el = scroller.current!;
    el.scrollBy({ top: d * el.clientHeight, behavior: 'smooth' });
  }, []);

  const changeSound = useCallback((s: Sound) => {
    setBlocked(false);
    setChosen(s);
    prefs.set('volume', s.volume);
    prefs.set('muted', s.muted);
  }, []);
  const onBlocked = useCallback(() => setBlocked(true), []);

  useEffect(() => {
    if (!blocked) return;
    const unlock = (e: Event) => {
      // Звук включается прямо в обработчике касания: так требует iOS
      scroller.current?.querySelectorAll('video').forEach((v) => { v.muted = false; });
      setBlocked(false);
      // Первое касание только включает звук и не ставит видео на паузу
      if ((e.target as HTMLElement).closest('.tap, .unmute')) e.stopPropagation();
    };
    window.addEventListener('click', unlock, true);
    window.addEventListener('keydown', unlock, true);
    return () => { window.removeEventListener('click', unlock, true); window.removeEventListener('keydown', unlock, true); };
  }, [blocked]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,.overlay')) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); go(1); }
      if (e.key === 'ArrowUp') { e.preventDefault(); go(-1); }
      if (e.key === 'm' || e.key === 'ь') setChosen((s) => { prefs.set('muted', !s.muted); return { ...s, muted: !s.muted }; });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [go]);

  const patch: Patch = useCallback((id, p) => setVideos((list) => list.map((v) => (v.id === id ? { ...v, ...p } : v))), [setVideos]);
  const follow = useCallback((authorId: string, state: FollowState) =>
    setVideos((list) => list.map((v) => (v.author.id === authorId ? { ...v, follow_state: state } : v))), [setVideos]);
  const { toast, fail } = useStore();

  const commented = videos.find((v) => v.id === comments);
  const shared = videos.find((v) => v.id === share);

  return (
    <div className="feed-wrap">
      <div className="feed" ref={scroller}>
        {videos.map((v, i) => (
          <Slide key={v.id} video={v} index={i} active={i === active} near={Math.abs(i - active) <= 1} overlayOpen={!!share}
            sound={sound} onSound={changeSound} onBlocked={onBlocked} patch={patch} follow={follow} onComments={setComments} onShare={setShare} />
        ))}
      </div>
      <div className="feed-arrows">
        <button className="icon-btn filled" onClick={() => go(-1)} disabled={active === 0} aria-label="Предыдущее видео"><ChevronUp /></button>
        <button className="icon-btn filled" onClick={() => go(1)} disabled={active >= videos.length - 1} aria-label="Следующее видео"><ChevronDown /></button>
      </div>
      {commented && <Comments video={commented} onClose={() => setComments(null)} onCount={(n) => patch(commented.id, { comments_count: n })} />}
      {shared && (
        <Share
          video={shared}
          onClose={() => setShare(null)}
          onRepost={async () => {
            try {
              const r = await api(`/videos/${shared.id}/repost`, shared.reposted ? 'DELETE' : 'PUT');
              patch(shared.id, { reposted: !shared.reposted, reposts_count: r.count });
              toast(shared.reposted ? 'Репост отменён' : 'Репост опубликован');
            } catch (e) { fail(e); }
          }}
          onDeleted={() => setVideos((l) => l.filter((v) => v.id !== shared.id))}
          onEdited={(v) => patch(v.id, v)}
        />
      )}
    </div>
  );
}

const Slide = memo(function Slide({ video, index, active, near, overlayOpen, sound, onSound, onBlocked, patch, follow, onComments, onShare }: {
  video: Video; index: number; active: boolean; near: boolean; overlayOpen: boolean; sound: Sound;
  onSound: (s: Sound) => void; onBlocked: () => void; patch: Patch; follow: (author: string, s: FollowState) => void;
  onComments: (id: string) => void; onShare: (id: string) => void;
}) {
  const { user, need, fail } = useStore();
  const ref = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [broken, setBroken] = useState(false);
  const [burst, setBurst] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const tap = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Играет только активный; остальные останавливаются и перематываются в начало
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!active) { el.pause(); if (el.currentTime) el.currentTime = 0; return; }
    setPaused(false);
    el.play().catch((e) => {
      if (e.name === 'NotAllowedError') { el.muted = true; onBlocked(); el.play().catch(() => setPaused(true)); }
    });
  }, [active, near]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (ref.current) { ref.current.muted = sound.muted; ref.current.volume = sound.volume; }
  }, [sound, near]);

  // Учёт просмотра: засчитываем после 2 секунд, при уходе отправляем итоговое время
  useEffect(() => {
    if (!active) return;
    let watched = 0;
    let counted = false;
    const send = () => api(`/videos/${video.id}/view`, 'POST', { watched }).then((r) => patch(video.id, { views_count: r.views })).catch(() => {});
    const timer = setInterval(() => {
      if (ref.current && !ref.current.paused && !document.hidden) watched += 0.5;
      if (!counted && watched >= Math.min(2, video.duration * 0.8)) { counted = true; send(); }
    }, 500);
    return () => { clearInterval(timer); if (counted) send(); };
  }, [active, video.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) { el.play().catch(() => {}); setPaused(false); } else { el.pause(); setPaused(true); }
  };
  useEffect(() => {
    if (!active || overlayOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target as HTMLElement).closest('input,textarea,button,.overlay')) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  async function toggleAction(kind: 'like' | 'save') {
    if (!need()) return;
    const [flag, count] = kind === 'like' ? (['liked', 'likes_count'] as const) : (['saved', 'saves_count'] as const);
    const was = video[flag];
    patch(video.id, { [flag]: !was, [count]: video[count] + (was ? -1 : 1) });
    try {
      const r = await api(`/videos/${video.id}/${kind}`, was ? 'DELETE' : 'PUT');
      patch(video.id, { [count]: r.count });
    } catch (e) { patch(video.id, { [flag]: was, [count]: video[count] }); fail(e); }
  }

  // Одно касание — пауза, двойное — лайк
  function onTap() {
    if (tap.current) {
      clearTimeout(tap.current);
      tap.current = undefined;
      if (!need()) return;
      setBurst((b) => b + 1);
      if (!video.liked) toggleAction('like');
    } else {
      tap.current = setTimeout(() => { tap.current = undefined; toggle(); }, 230);
    }
  }

  function seek(e: React.PointerEvent<HTMLDivElement>) {
    const el = ref.current;
    if (!el) return;
    const r = e.currentTarget.getBoundingClientRect();
    el.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * video.duration;
  }

  const portrait = video.height / video.width > 1.5;
  const own = user?.id === video.author.id;

  return (
    <section className="slide" data-index={index}>
      <div className={`player ${portrait ? 'portrait' : ''}`} style={{ '--ratio': String(video.width / video.height) } as React.CSSProperties}>
        {/* Размытая подложка заполняет поля у квадратных и горизонтальных видео, само видео не обрезается */}
        {near && !portrait && <img className="backdrop" src={video.cover} alt="" />}
        {near ? (
          <video
            ref={ref} src={video.url} poster={video.cover} playsInline loop muted={sound.muted}
            preload={active || !prefs.get('saver', false) ? 'auto' : 'none'}
            onTimeUpdate={(e) => bar.current && (bar.current.style.transform = `scaleX(${e.currentTarget.currentTime / (video.duration || 1)})`)}
            onWaiting={() => setBuffering(true)} onPlaying={() => { setBuffering(false); setPaused(false); }} onCanPlay={() => setBuffering(false)}
            onError={() => setBroken(true)}
          />
        ) : <img className="poster" src={video.cover} alt="" loading="lazy" decoding="async" />}
        <div className="tap" onClick={onTap} role="button" aria-label={paused ? 'Воспроизвести' : 'Пауза'} />
        {burst > 0 && <Heart key={burst} className="burst" size={110} fill="currentColor" />}
        {paused && active && <div className="paused-mark"><Play size={38} fill="currentColor" /></div>}
        {buffering && active && !paused && <div className="buffering" />}
        {broken && <div className="broken">Это устройство не может воспроизвести видео</div>}

        <div className="player-top">
          <button className="icon-btn glass" onClick={toggle} aria-label={paused ? 'Воспроизвести' : 'Пауза'}>{paused ? <Play size={18} /> : <Pause size={18} />}</button>
          <div className="volume">
            <button className="icon-btn glass" onClick={() => onSound({ ...sound, muted: !sound.muted, volume: sound.volume || 1 })} aria-label={sound.muted ? 'Включить звук' : 'Выключить звук'}>
              {sound.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <input type="range" min={0} max={1} step={0.05} value={sound.muted ? 0 : sound.volume} aria-label="Громкость"
              onChange={(e) => { const volume = Number(e.target.value); onSound({ volume, muted: volume === 0 }); }} />
          </div>
          {sound.muted && active && <button className="unmute" onClick={() => onSound({ muted: false, volume: sound.volume || 1 })}>Включить звук</button>}
        </div>

        <div className="info">
          {video.reposted_by && <div className="reposted"><Repeat2 size={14} /> {video.reposted_by} сделал(а) репост</div>}
          <Link to={`/@${video.author.username}`} className="author">{video.author.display_name} <Verified on={video.author.is_verified} /><span>@{video.author.username}</span></Link>
          {video.description && (
            <p className={expanded ? 'open' : ''} onClick={() => setExpanded((x) => !x)}><RichText text={video.description} /></p>
          )}
          <div className="meta">
            {video.track_id
              ? <Link className="music" to={`/music/${video.track_id}`}><Music2 size={14} /><span>{video.music}</span></Link>
              : <span className="music"><Music2 size={14} /><span>{video.music}</span></span>}
            <span className="views"><Eye size={14} /> {num(video.views_count)}</span>
          </div>
        </div>
        <div className="progress" onPointerDown={seek}><div ref={bar} /></div>
      </div>

      <aside className="rail">
        <div className="rail-avatar">
          <Link to={`/@${video.author.username}`} aria-label="Профиль автора"><Avatar user={video.author} size={48} /></Link>
          {!own && (
            <button className={`follow-dot ${video.follow_state ? 'done' : ''}`} aria-label={video.follow_state ? 'Отписаться' : 'Подписаться'}
              onClick={async () => {
                if (!need()) return;
                try { follow(video.author.id, (await api(`/users/${video.author.username}/follow`, video.follow_state ? 'DELETE' : 'PUT')).follow_state); } catch (e) { fail(e); }
              }}>
              {video.follow_state ? <Check size={14} strokeWidth={3} /> : <Plus size={14} strokeWidth={3} />}
            </button>
          )}
        </div>
        <button className={`act like ${video.liked ? 'on' : ''}`} onClick={() => toggleAction('like')} aria-label="Нравится" aria-pressed={video.liked}>
          <i><Heart fill={video.liked ? 'currentColor' : 'none'} /></i><span>{num(video.likes_count)}</span>
        </button>
        <button className="act" onClick={() => onComments(video.id)} aria-label="Комментарии">
          <i><MessageCircle /></i><span>{num(video.comments_count)}</span>
        </button>
        <button className={`act save ${video.saved ? 'on' : ''}`} onClick={() => toggleAction('save')} aria-label="В избранное" aria-pressed={video.saved}>
          <i><Bookmark fill={video.saved ? 'currentColor' : 'none'} /></i><span>{num(video.saves_count)}</span>
        </button>
        <button className={`act ${video.reposted ? 'on repost' : ''}`} onClick={() => onShare(video.id)} aria-label="Поделиться">
          <i>{video.reposted ? <Repeat2 /> : <Share2 />}</i><span>{num(video.reposts_count)}</span>
        </button>
      </aside>
    </section>
  );
});
