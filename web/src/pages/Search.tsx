import { Hash, Search as SearchIcon, SearchX, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Empty, LoadError, PageHeader, Spinner, UserRow, useLoad } from '../components/ui';
import { VideoGrid } from '../components/VideoGrid';
import { num } from '../lib/format';
import type { Tag, UserCard, Video } from '../lib/types';

const TagRow = ({ t }: { t: Tag }) => (
  <Link className="row" to={`/tag/${encodeURIComponent(t.tag)}`}>
    <span className="hash"><Hash /></span>
    <div className="row-main"><b>{t.tag}</b><span className="muted">{num(t.videos)} видео · {num(t.views)} просмотров</span></div>
  </Link>
);

export function Search() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const [text, setText] = useState(query);
  const [tab, setTab] = useState<'all' | 'users' | 'videos' | 'tags'>('all');

  useEffect(() => {
    const t = setTimeout(() => text.trim() !== query && setParams(text.trim() ? { q: text.trim() } : {}, { replace: true }), 300);
    return () => clearTimeout(t);
  }, [text, query, setParams]);

  return (
    <div className="page">
      <div className="search-bar">
        <SearchIcon size={18} />
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Люди, видео, #хештеги" aria-label="Поиск" enterKeyHint="search" />
        {text && <button onClick={() => setText('')} aria-label="Очистить"><X size={16} /></button>}
      </div>
      {query ? <Results q={query} tab={tab} setTab={setTab} /> : <Discover />}
    </div>
  );
}

function Results({ q, tab, setTab }: { q: string; tab: string; setTab: (t: any) => void }) {
  const { data, error, reload } = useLoad<{ users: UserCard[]; videos: Video[]; tags: Tag[] }>(`/search?q=${encodeURIComponent(q)}`);
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Spinner />;
  const nothing = !data.users.length && !data.videos.length && !data.tags.length;
  return (
    <>
      <div className="tabs text">
        {[['all', 'Всё'], ['users', 'Люди'], ['videos', 'Видео'], ['tags', 'Хештеги']].map(([t, l]) => <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{l}</button>)}
      </div>
      {nothing && <Empty icon={<SearchX />} title="Ничего не найдено" text="Попробуйте другой запрос" />}
      {(tab === 'all' || tab === 'users') && data.users.slice(0, tab === 'all' ? 4 : 30).map((u) => <UserRow key={u.id} user={u} />)}
      {(tab === 'all' || tab === 'tags') && data.tags.slice(0, tab === 'all' ? 3 : 20).map((t) => <TagRow key={t.tag} t={t} />)}
      {(tab === 'all' || tab === 'videos') && <VideoGrid videos={data.videos} />}
      {!nothing && tab !== 'all' && !data[tab as 'users'].length && <p className="muted center-text">В этом разделе пусто</p>}
    </>
  );
}

function Discover() {
  const { data, error, reload } = useLoad<{ tags: Tag[]; videos: Video[]; creators: UserCard[] }>('/discover');
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Spinner />;
  return (
    <>
      {!!data.tags.length && <><h3 className="section">В тренде</h3><div className="chips wrap">{data.tags.map((t) => <Link key={t.tag} to={`/tag/${encodeURIComponent(t.tag)}`}>#{t.tag} <small>{num(t.views)}</small></Link>)}</div></>}
      {!!data.creators.length && <><h3 className="section">Рекомендуемые авторы</h3>{data.creators.slice(0, 5).map((u) => <UserRow key={u.id} user={u} />)}</>}
      <h3 className="section">Популярные видео</h3>
      {data.videos.length ? <VideoGrid videos={data.videos} /> : <Empty icon={<SearchIcon />} title="Пока нет видео" />}
    </>
  );
}

export function TagPage() {
  const { tag = '' } = useParams();
  const { data, error, reload } = useLoad<{ videos: Video[] }>(`/tags/${encodeURIComponent(tag)}`);
  return (
    <div className="page">
      <PageHeader title={`#${tag}`} />
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : data.videos.length ? <VideoGrid videos={data.videos} /> : <Empty icon={<Hash />} title="Нет видео с этим хештегом" />}
    </div>
  );
}
