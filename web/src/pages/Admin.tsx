import { BadgeCheck, Ban, Flag, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { REASONS } from '../components/Report';
import { Avatar, Confirm, Empty, LoadError, PageHeader, Spinner, useLoad, Verified } from '../components/ui';
import { api } from '../lib/api';
import { ago, num } from '../lib/format';
import { useStore } from '../lib/store';
import type { UserCard, Video } from '../lib/types';

const TABS = { stats: 'Статистика', reports: 'Жалобы', users: 'Пользователи', videos: 'Публикации' };

export function Admin() {
  const { user } = useStore();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') ?? 'stats') as keyof typeof TABS;
  if (!user?.is_admin) return <div className="page"><PageHeader title="Администрирование" /><Empty icon={<ShieldCheck />} title="Доступ только для администраторов" /></div>;
  return (
    <div className="page wide">
      <PageHeader title="Панель администратора" />
      <div className="tabs text">
        {Object.entries(TABS).map(([k, l]) => <button key={k} className={k === tab ? 'on' : ''} onClick={() => setParams({ tab: k }, { replace: true })}>{l}</button>)}
      </div>
      {tab === 'reports' ? <Reports /> : tab === 'users' ? <Users /> : tab === 'videos' ? <Videos /> : <Stats />}
    </div>
  );
}

function Stats() {
  const { data, error, reload } = useLoad<{ totals: Record<string, number>; days: { day: string; users: number; videos: number }[]; storage: { used: number; limit: number } | null }>('/admin/stats');
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Spinner />;
  const labels: Record<string, string> = { users: 'Пользователей', new_users: 'Новых за 7 дней', banned: 'Заблокировано', videos: 'Видео', views: 'Просмотров', likes: 'Лайков', comments: 'Комментариев', messages: 'Сообщений', stories: 'Историй сейчас', tracks: 'Мелодий', open_reports: 'Открытых жалоб', verification_requests: 'Заявок на значок' };
  const max = Math.max(1, ...data.days.flatMap((d) => [d.users, d.videos]));
  return (
    <>
      <div className="cards">{Object.entries(labels).map(([k, l]) => <div className="card" key={k}><b>{num(data.totals[k])}</b><span>{l}</span></div>)}</div>
      {data.storage && (
        <>
          <h3 className="section">Место для файлов</h3>
          <p className="muted">Занято {Math.round(data.storage.used / 1048576)} МБ из {Math.round(data.storage.limit / 1048576)} МБ</p>
          <div className="meter"><div style={{ width: `${Math.min(100, (data.storage.used / data.storage.limit) * 100)}%` }} /></div>
        </>
      )}
      <h3 className="section">Последние 14 дней</h3>
      <div className="legend"><span><i className="pink" /> регистрации</span><span><i className="cyan" /> видео</span></div>
      <div className="chart">
        {data.days.map((d) => (
          <div key={d.day} title={`${d.day}: регистраций ${d.users}, видео ${d.videos}`}>
            <div className="bars"><i className="pink" style={{ height: `${(d.users / max) * 100}%` }} /><i className="cyan" style={{ height: `${(d.videos / max) * 100}%` }} /></div>
            <small>{d.day.slice(8)}</small>
          </div>
        ))}
      </div>
    </>
  );
}

type AdminUser = UserCard & { email: string; is_banned: boolean; is_admin: boolean; videos: number; created_at: string; verification_requested_at: string | null };

function Users() {
  const { fail } = useStore();
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState('all');
  const { data, error, reload } = useLoad<{ users: AdminUser[] }>(`/admin/users?q=${encodeURIComponent(term)}&filter=${filter}`);
  const [doomed, setDoomed] = useState<AdminUser | null>(null);
  const patch = async (id: string, body: object) => { try { await api(`/admin/users/${id}`, 'PATCH', body); reload(); } catch (e) { fail(e); } };
  return (
    <>
      <div className="toolbar">
        <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Имя, @username или email" aria-label="Поиск пользователей" />
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Фильтр"><option value="all">Все</option><option value="requests">Ждут верификации</option><option value="banned">Заблокированные</option></select>
      </div>
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : !data.users.length ? <p className="muted center-text">Никого не найдено</p> : data.users.map((u) => (
        <div className="row admin-row" key={u.id}>
          <Link to={`/@${u.username}`}><Avatar user={u} /></Link>
          <div className="row-main">
            <b>{u.display_name} <Verified on={u.is_verified} />{u.is_admin && <em className="chip">админ</em>}{u.is_banned && <em className="chip red">заблокирован</em>}</b>
            <span className="muted">@{u.username} · {u.email} · видео: {u.videos} · {ago(u.created_at)}</span>
          </div>
          <div className="inline-actions">
            <button className="btn small" onClick={() => patch(u.id, { is_verified: !u.is_verified })}><BadgeCheck size={15} /> {u.is_verified ? 'Снять значок' : u.verification_requested_at ? 'Подтвердить' : 'Выдать значок'}</button>
            {u.verification_requested_at && !u.is_verified && <button className="btn small" onClick={() => patch(u.id, { is_verified: false })}>Отклонить</button>}
            {!u.is_admin && <button className={`btn small ${u.is_banned ? '' : 'danger'}`} onClick={() => patch(u.id, { is_banned: !u.is_banned })}><Ban size={15} /> {u.is_banned ? 'Разблокировать' : 'Заблокировать'}</button>}
            {!u.is_admin && <button className="btn small danger" onClick={() => setDoomed(u)}><Trash2 size={15} /> Удалить</button>}
          </div>
        </div>
      ))}
      {doomed && <Confirm title={`Удалить @${doomed.username}?`} text="Аккаунт, его видео, истории, музыка, комментарии и сообщения будут удалены навсегда." action="Удалить навсегда"
        onClose={() => setDoomed(null)} onConfirm={async () => { await api(`/admin/users/${doomed.id}`, 'DELETE'); reload(); }} />}
    </>
  );
}

function Videos() {
  const { data, error, reload } = useLoad<{ videos: Video[] }>('/admin/videos');
  const [doomed, setDoomed] = useState<Video | null>(null);
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Spinner />;
  return (
    <>
      {!data.videos.length && <p className="muted center-text">Публикаций нет</p>}
      {data.videos.map((v) => (
        <div className="row admin-row" key={v.id}>
          <Link to={`/v/${v.id}`}><img className="notice-cover" src={v.cover} alt="" loading="lazy" /></Link>
          <div className="row-main">
            <b>@{v.author.username}</b>
            <span className="one-line">{v.description || 'Без описания'}</span>
            <span className="muted">{num(v.views_count)} просм. · {num(v.likes_count)} лайков · {ago(v.created_at)}</span>
          </div>
          <button className="btn small danger" onClick={() => setDoomed(v)}><Trash2 size={15} /> Удалить</button>
        </div>
      ))}
      {doomed && <Confirm title="Удалить видео?" text={`Публикация @${doomed.author.username} будет удалена безвозвратно.`} action="Удалить"
        onClose={() => setDoomed(null)} onConfirm={async () => { await api(`/videos/${doomed.id}`, 'DELETE'); reload(); }} />}
    </>
  );
}

interface ReportRow {
  id: string; reporter: string | null; target_type: 'video' | 'comment' | 'user'; reason: keyof typeof REASONS; details: string; status: string; created_at: string;
  target: { text: string; author: string; cover?: string; video_id?: string } | null;
}

function Reports() {
  const { fail } = useStore();
  const { data, error, reload } = useLoad<{ reports: ReportRow[] }>('/admin/reports');
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Spinner />;
  if (!data.reports.length) return <Empty icon={<Flag />} title="Жалоб нет" />;
  const act = async (id: string, action: string) => { try { await api(`/admin/reports/${id}`, 'POST', { action }); reload(); } catch (e) { fail(e); } };
  const kind = { video: 'Видео', comment: 'Комментарий', user: 'Профиль' };
  return (
    <>
      {data.reports.map((r) => (
        <div className={`report ${r.status}`} key={r.id}>
          {r.target?.cover && <Link to={`/v/${r.target.video_id}`}><img className="notice-cover" src={r.target.cover} alt="" /></Link>}
          <div className="row-main">
            <b>{kind[r.target_type]} · {REASONS[r.reason]}</b>
            {r.target ? (
              <span>
                <Link className="tag-link" to={r.target.video_id ? `/v/${r.target.video_id}` : `/@${r.target.author}`}>@{r.target.author}</Link>: {r.target.text || 'без текста'}
              </span>
            ) : <span className="muted">Объект удалён</span>}
            {r.details && <span>«{r.details}»</span>}
            <span className="muted">от @{r.reporter ?? 'удалённого пользователя'} · {ago(r.created_at)}</span>
          </div>
          {r.status === 'open' ? (
            <div className="inline-actions">
              {r.target && <button className="btn small danger" onClick={() => act(r.id, 'delete')}>{r.target_type === 'user' ? 'Заблокировать' : 'Удалить контент'}</button>}
              <button className="btn small" onClick={() => act(r.id, 'resolve')}>Решено</button>
              <button className="btn small" onClick={() => act(r.id, 'dismiss')}>Отклонить</button>
            </div>
          ) : <em className="chip">{r.status === 'resolved' ? 'решена' : 'отклонена'}</em>}
        </div>
      ))}
    </>
  );
}
