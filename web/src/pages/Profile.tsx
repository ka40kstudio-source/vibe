import { BadgeCheck, Ban, Bookmark, Camera, Flag, Grid3x3, Heart, Link2, Lock, LogIn, MoreHorizontal, Repeat2, Send, Settings, Shield, Trash2, UserX } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Report } from '../components/Report';
import { Avatar, Confirm, Empty, FollowButton, LoadError, PageHeader, Sheet, Spinner, UserRow, useLoad, Verified } from '../components/ui';
import { VideoGrid } from '../components/VideoGrid';
import { api } from '../lib/api';
import { num } from '../lib/format';
import { useStore } from '../lib/store';
import type { Profile as P, UserCard, Video } from '../lib/types';

const TABS = [
  ['videos', 'Публикации', Grid3x3], ['reposts', 'Репосты', Repeat2], ['liked', 'Понравившиеся', Heart], ['saved', 'Избранное', Bookmark],
] as const;

export function Profile() {
  const { handle = '' } = useParams();
  const { user, need } = useStore();
  if (handle === 'me') {
    if (user) return <ProfileView key={user.username} name={user.username} />;
    return <div className="page"><Empty icon={<LogIn />} title="Ваш профиль" text="Войдите или зарегистрируйтесь, чтобы публиковать видео"><button className="btn primary" onClick={need}>Войти</button></Empty></div>;
  }
  if (!handle.startsWith('@')) return <div className="page"><Empty icon={<UserX />} title="Страница не найдена"><Link className="btn" to="/">На главную</Link></Empty></div>;
  return <ProfileView key={handle} name={handle.slice(1)} />;
}

function ProfileView({ name }: { name: string }) {
  const { user, need, toast, fail } = useStore();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const own = user?.username.toLowerCase() === name.toLowerCase();
  const tabs = TABS.filter(([t]) => own || t !== 'saved');
  const tab = tabs.find(([t]) => t === params.get('tab'))?.[0] ?? 'videos';
  const profile = useLoad<{ user: P }>(`/users/${encodeURIComponent(name)}`);
  const videos = useLoad<{ videos: Video[]; hidden?: boolean }>(profile.data ? `/users/${encodeURIComponent(name)}/videos?tab=${tab}` : null);
  const [list, setList] = useState<'followers' | 'following' | null>(null);
  const [menu, setMenu] = useState<'menu' | 'block' | 'report' | 'edit' | 'delete' | null>(null);

  if (profile.error) return <div className="page"><PageHeader title={`@${name}`} /><LoadError error={profile.error} retry={profile.reload} /></div>;
  const u = profile.data?.user;
  if (!u) return <div className="page"><Spinner /></div>;

  const share = async () => {
    const link = `${window.location.origin}/@${u.username}`;
    try { await navigator.clipboard.writeText(link); toast('Ссылка на профиль скопирована'); } catch { window.prompt('Ссылка на профиль', link); }
  };
  const unblock = async () => { try { await api(`/users/${u.username}/block`, 'DELETE'); profile.reload(); videos.reload(); } catch (e) { fail(e); } };

  return (
    <div className="page">
      <PageHeader title={<>{u.display_name} <Verified on={u.is_verified} /></>} back={!own}>
        {own ? <>{user!.is_admin && <Link to="/admin" className="icon-btn" aria-label="Панель администратора"><Shield /></Link>}<Link to="/settings" className="icon-btn" aria-label="Настройки"><Settings /></Link></> : <button className="icon-btn" onClick={() => setMenu('menu')} aria-label="Ещё"><MoreHorizontal /></button>}
      </PageHeader>
      <div className="profile">
        <Avatar user={u} size={104} />
        <h2>@{u.username} <Verified on={u.is_verified} size={18} /></h2>
        <div className="stats">
          <button onClick={() => setList('following')}><b>{num(u.following)}</b><span>Подписки</span></button>
          <button onClick={() => setList('followers')}><b>{num(u.followers)}</b><span>Подписчики</span></button>
          <div><b>{num(u.likes)}</b><span>Лайки</span></div>
        </div>
        <div className="profile-actions">
          {own ? (
            <><button className="btn" onClick={() => setMenu('edit')}>Редактировать профиль</button><button className="btn" onClick={share} aria-label="Копировать ссылку"><Link2 size={18} /></button></>
          ) : u.blocked_by_me ? <button className="btn" onClick={unblock}>Разблокировать</button> : (
            <>
              <FollowButton username={u.username} state={u.follow_state} onChange={() => { profile.reload(); videos.reload(); }} />
              {(u.can_message || !user) && <button className="btn" onClick={() => need() && navigate(`/messages/${u.username}`)}><Send size={17} /> Сообщение</button>}
            </>
          )}
        </div>
        {u.bio && <p className="bio">{u.bio}</p>}
      </div>

      <div className="tabs">
        {tabs.map(([t, label, Icon]) => (
          <button key={t} className={t === tab ? 'on' : ''} onClick={() => setParams(t === 'videos' ? {} : { tab: t }, { replace: true })} title={label} aria-label={label}>
            <Icon size={20} /><span>{label}</span>
          </button>
        ))}
      </div>
      {!u.can_view ? (
        <Empty icon={u.blocked_by_me ? <Ban /> : <Lock />} title={u.blocked_by_me ? 'Пользователь заблокирован' : 'Закрытый аккаунт'} text={u.blocked_by_me ? undefined : 'Подпишитесь, чтобы видеть публикации'} />
      ) : videos.error ? <LoadError error={videos.error} retry={videos.reload} /> : !videos.data ? <Spinner /> : videos.data.hidden ? (
        <Empty icon={<Lock />} title="Пользователь скрыл этот раздел" />
      ) : videos.data.videos.length ? <VideoGrid videos={videos.data.videos} /> : (
        <Empty icon={<Grid3x3 />} title="Здесь пока пусто">{own && tab === 'videos' && <Link className="btn primary" to="/upload">Опубликовать первое видео</Link>}</Empty>
      )}

      {list && <People name={u.username} type={list} onClose={() => { setList(null); profile.reload(); }} />}
      {menu === 'menu' && (
        <Sheet title={`@${u.username}`} onClose={() => setMenu(null)} className="compact">
          <div className="sheet-body actions-list">
            <button onClick={() => { share(); setMenu(null); }}><Link2 /> Копировать ссылку</button>
            {user?.is_admin && <button onClick={async () => {
              try { await api(`/admin/users/${u.id}`, 'PATCH', { is_verified: !u.is_verified }); profile.reload(); setMenu(null); } catch (e) { fail(e); }
            }}><BadgeCheck /> {u.is_verified ? 'Снять галочку' : 'Выдать галочку'}</button>}
            {user?.is_admin && <button className="danger-text" onClick={() => setMenu('delete')}><Trash2 /> Удалить пользователя</button>}
            <button onClick={() => need() && setMenu('report')}><Flag /> Пожаловаться</button>
            <button className="danger-text" onClick={() => { if (!need()) return; if (u.blocked_by_me) { unblock(); setMenu(null); } else setMenu('block'); }}><Ban /> {u.blocked_by_me ? 'Разблокировать' : 'Заблокировать'}</button>
          </div>
        </Sheet>
      )}
      {menu === 'block' && <Confirm title={`Заблокировать @${u.username}?`} text="Пользователь не сможет видеть ваш профиль, писать вам и комментировать ваши видео." action="Заблокировать"
        onClose={() => setMenu(null)} onConfirm={async () => { await api(`/users/${u.username}/block`, 'PUT'); profile.reload(); videos.reload(); }} />}
      {menu === 'delete' && <Confirm title={`Удалить @${u.username}?`} text="Аккаунт и все его публикации будут удалены навсегда." action="Удалить навсегда"
        onClose={() => setMenu(null)} onConfirm={async () => { await api(`/admin/users/${u.id}`, 'DELETE'); navigate('/', { replace: true }); }} />}
      {menu === 'report' && <Report type="user" id={u.id} onClose={() => setMenu(null)} />}
      {menu === 'edit' && <EditProfile bio={u.bio} onClose={() => setMenu(null)} onSaved={(next) => { setMenu(null); if (next !== u.username) navigate(`/@${next}`, { replace: true }); else profile.reload(); }} />}
    </div>
  );
}

function People({ name, type, onClose }: { name: string; type: 'followers' | 'following'; onClose: () => void }) {
  const { data, error, reload } = useLoad<{ users: UserCard[] }>(`/users/${name}/${type}`);
  return (
    <Sheet title={type === 'followers' ? 'Подписчики' : 'Подписки'} onClose={onClose}>
      <div className="sheet-body" onClick={(e) => (e.target as HTMLElement).closest('a') && !(e.target as HTMLElement).closest('button') && onClose()}>
        {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : data.users.length ? data.users.map((u) => <UserRow key={u.id} user={u} />) : <p className="muted center-text">Список пуст</p>}
      </div>
    </Sheet>
  );
}

function EditProfile({ bio: initial, onClose, onSaved }: { bio: string; onClose: () => void; onSaved: (username: string) => void }) {
  const { user, setUser, toast, fail } = useStore();
  const [name, setName] = useState(user!.display_name);
  const [username, setUsername] = useState(user!.username);
  const [bio, setBio] = useState(initial);
  const [busy, setBusy] = useState(false);
  async function avatar(file?: File) {
    if (!file) return;
    const form = new FormData();
    form.append('avatar', file);
    setBusy(true);
    try { setUser((await api('/account/avatar', 'POST', form)).user); toast('Фото обновлено'); } catch (e) { fail(e); }
    setBusy(false);
  }
  return (
    <Sheet title="Редактировать профиль" onClose={onClose}>
      <form className="sheet-body stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          const r = await api('/account/profile', 'PATCH', { display_name: name, username, bio });
          setUser(r.user); toast('Профиль сохранён'); onSaved(r.user.username);
        } catch (err) { fail(err); }
      }}>
        <label className="avatar-edit">
          <Avatar user={user!} size={96} />
          <span><Camera size={16} /></span>
          <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => avatar(e.target.files?.[0])} />
          <small className="muted">{busy ? 'Загружаем…' : 'Изменить фото'}</small>
        </label>
        <label className="field">Имя<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></label>
        <label className="field">@username<input value={username} onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_.]/g, ''))} minLength={3} maxLength={24} required /></label>
        <label className="field">О себе<textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={200} rows={3} /></label>
        <button className="btn primary">Сохранить</button>
      </form>
    </Sheet>
  );
}
