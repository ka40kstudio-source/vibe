import { Clapperboard, Search, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Feed } from '../components/Feed';
import { StoriesBar } from '../components/Stories';
import { Empty, LoadError, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import type { Video } from '../lib/types';

type Tab = 'following' | 'foryou' | 'popular';
const TABS: [Tab, string][] = [['following', 'Подписки'], ['foryou', 'Для вас'], ['popular', 'Популярное']];

// Лента сохраняется при переходах между страницами
const cache = new Map<string, { videos: Video[]; index: number }>();

export function Home({ onStory }: { onStory: () => void }) {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get('feed'))?.[0] ?? 'foryou') as Tab;
  const { user } = useStore();
  // Истории видны над первым видео и прячутся при прокрутке дальше
  const [index, setIndex] = useState(0);
  return (
    <div className={`home ${user ? 'has-stories' : ''} ${index > 0 ? 'scrolled' : ''}`}>
      <nav className="feed-tabs">
        {TABS.map(([t, label]) => <button key={t} className={t === tab ? 'on' : ''} onClick={() => setParams(t === 'foryou' ? {} : { feed: t }, { replace: true })}>{label}</button>)}
        <Link to="/search" className="feed-search" aria-label="Поиск"><Search size={20} /></Link>
      </nav>
      <StoriesBar onCreate={onStory} />
      {tab === 'following' && !user ? (
        <Empty icon={<Users />} title="Подписки" text="Войдите, чтобы видеть видео тех, на кого вы подписаны"><Link className="btn primary" to="/login">Войти</Link></Empty>
      ) : <Stream key={`${user?.id}-${tab}`} tab={tab} cacheKey={`${user?.id}-${tab}`} onPosition={setIndex} />}
    </div>
  );
}

function Stream({ tab, cacheKey, onPosition }: { tab: Tab; cacheKey: string; onPosition: (i: number) => void }) {
  const saved = useRef(cache.get(cacheKey));
  const [videos, setVideos] = useState<Video[] | null>(saved.current?.videos ?? null);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const done = useRef(false);
  const list = useRef<Video[]>(saved.current?.videos ?? []);
  const index = useRef(saved.current?.index ?? 0);
  if (videos) list.current = videos;

  const more = useCallback(async () => {
    if (busy.current || done.current) return;
    busy.current = true;
    try {
      const seen = list.current.slice(-300).map((v) => v.id).join(',');
      const r = await api<{ videos: Video[] }>(`/videos/feed?type=${tab}&exclude=${seen}`);
      if (!r.videos.length) done.current = true;
      setVideos((prev) => [...(prev ?? []), ...r.videos.filter((v) => !prev?.some((p) => p.id === v.id))]);
      setError('');
    } catch (e: any) { setError(e.message); }
    busy.current = false;
  }, [tab]);

  useEffect(() => {
    if (!list.current.length) more();
    return () => { if (list.current.length) cache.set(cacheKey, { videos: list.current, index: index.current }); };
  }, [more, cacheKey]);

  const update = useCallback((fn: (v: Video[]) => Video[]) => setVideos((p) => fn(p ?? [])), []);

  if (!videos) return error ? <LoadError error={error} retry={more} /> : <Spinner />;
  if (!videos.length) return (
    <Empty icon={<Clapperboard />} title={tab === 'following' ? 'Здесь появятся видео из подписок' : 'Пока нет ни одного видео'}
      text={tab === 'following' ? 'Найдите интересных авторов и подпишитесь' : 'Станьте первым автором'}>
      <Link className="btn primary" to={tab === 'following' ? '/search' : '/upload'}>{tab === 'following' ? 'Найти авторов' : 'Опубликовать видео'}</Link>
    </Empty>
  );
  return <Feed videos={videos} setVideos={update} initialIndex={Math.min(index.current, videos.length - 1)} onNearEnd={more} onIndex={(i) => { index.current = i; onPosition(i); }} />;
}
