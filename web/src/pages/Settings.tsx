import { BadgeCheck, ChevronRight, History as HistoryIcon, KeyRound, LogOut, Shield, Trash2, UserX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Empty, LoadError, PageHeader, Sheet, Spinner, Toggle, UserRow, useLoad } from '../components/ui';
import { VideoGrid } from '../components/VideoGrid';
import { api } from '../lib/api';
import { prefs } from '../lib/format';
import { useStore } from '../lib/store';
import type { UserCard, Video } from '../lib/types';

export const applyTheme = () => { document.documentElement.dataset.theme = prefs.get('theme', 'dark'); };

export function Settings() {
  const { user, setUser, toast, fail } = useStore();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'password' | 'delete' | 'blocked' | null>(null);
  const [theme, setTheme] = useState(prefs.get('theme', 'dark'));
  const [saver, setSaver] = useState(prefs.get('saver', false));
  useEffect(() => { prefs.set('theme', theme); applyTheme(); }, [theme]);
  const me = user!;

  const save = async (patch: object) => {
    try { setUser((await api('/account/settings', 'PATCH', patch)).user); toast('Сохранено'); } catch (e) { fail(e); }
  };
  const logout = async () => {
    // Полная перезагрузка: сбрасывает кэш лент и не даёт защищённой странице увести на экран входа
    try { await api('/auth/logout', 'POST'); window.location.assign('/'); } catch (e) { fail(e); }
  };
  const notify = (key: string, label: string) => <Toggle label={label} checked={me.notify[key] !== false} onChange={(v) => save({ notify: { [key]: v } })} />;

  return (
    <div className="page narrow">
      <PageHeader title="Настройки" />
      <h3 className="section">Аккаунт</h3>
      <div className="group">
        <div className="setting"><span><b>Email</b><small>{me.email}</small></span></div>
        <button className="setting" onClick={() => setSheet('password')}><span><b><KeyRound size={17} /> Сменить пароль</b></span><ChevronRight /></button>
        <button className="setting" disabled={me.is_verified || !!me.verification_requested_at} onClick={async () => {
          try { setUser((await api('/account/verification', 'POST')).user); toast('Заявка отправлена'); } catch (e) { fail(e); }
        }}><span><b><BadgeCheck size={17} /> Верификация</b><small>{me.is_verified ? 'Аккаунт подтверждён' : me.verification_requested_at ? 'Заявка на рассмотрении' : 'Отправить заявку на значок'}</small></span><ChevronRight /></button>
        <Link className="setting" to="/history"><span><b><HistoryIcon size={17} /> История просмотров</b></span><ChevronRight /></Link>
        {me.is_admin && <Link className="setting" to="/admin"><span><b><Shield size={17} /> Панель администратора</b></span><ChevronRight /></Link>}
      </div>

      <h3 className="section">Приватность</h3>
      <div className="group">
        <Toggle label="Закрытый аккаунт" hint="Видео видят только одобренные подписчики" checked={me.is_private} onChange={(v) => save({ is_private: v })} />
        <Toggle label="Показывать понравившиеся" hint="Другие увидят вкладку с лайками" checked={me.show_liked} onChange={(v) => save({ show_liked: v })} />
        <Toggle label="Сохранять историю просмотров" checked={me.keep_history} onChange={(v) => save({ keep_history: v })} />
        <label className="setting"><span><b>Кто может писать мне</b></span>
          <select value={me.allow_messages} onChange={(e) => save({ allow_messages: e.target.value })}>
            <option value="everyone">Все</option><option value="friends">Взаимные подписки</option><option value="nobody">Никто</option>
          </select>
        </label>
        <button className="setting" onClick={() => setSheet('blocked')}><span><b><UserX size={17} /> Чёрный список</b></span><ChevronRight /></button>
      </div>

      <h3 className="section">Уведомления</h3>
      <div className="group">
        {notify('follows', 'Новые подписчики')}
        {notify('likes', 'Лайки и репосты')}
        {notify('comments', 'Комментарии и ответы')}
        {notify('mentions', 'Упоминания')}
        {notify('messages', 'Сообщения')}
      </div>

      <h3 className="section">Приложение</h3>
      <div className="group">
        <label className="setting"><span><b>Тема</b></span>
          <select value={theme} onChange={(e) => setTheme(e.target.value)}><option value="dark">Тёмная</option><option value="black">Чёрная (AMOLED)</option></select>
        </label>
        <Toggle label="Экономия ресурсов" hint="Меньше анимаций и предзагрузки для слабых устройств" checked={saver} onChange={(v) => { setSaver(v); prefs.set('saver', v); document.documentElement.classList.toggle('saver', v); }} />
      </div>

      <div className="group">
        <button className="setting" onClick={logout}><span><b><LogOut size={17} /> Выйти из аккаунта</b></span></button>
        <button className="setting danger-text" onClick={() => setSheet('delete')}><span><b><Trash2 size={17} /> Удалить аккаунт</b></span></button>
      </div>

      {sheet === 'password' && <PasswordSheet onClose={() => setSheet(null)} />}
      {sheet === 'delete' && <DeleteSheet onClose={() => setSheet(null)} />}
      {sheet === 'blocked' && <Blocked onClose={() => setSheet(null)} />}
    </div>
  );
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const { toast, fail } = useStore();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  return (
    <Sheet title="Сменить пароль" onClose={onClose} className="compact">
      <form className="sheet-body stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api('/auth/password', 'POST', { current, password }); toast('Пароль изменён'); onClose(); } catch (err) { fail(err); }
      }}>
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Текущий пароль" autoComplete="current-password" required />
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Новый пароль (от 8 символов)" autoComplete="new-password" minLength={8} required />
        <button className="btn primary">Сменить</button>
      </form>
    </Sheet>
  );
}

function DeleteSheet({ onClose }: { onClose: () => void }) {
  const { setUser, toast, fail } = useStore();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  return (
    <Sheet title="Удалить аккаунт" onClose={onClose} className="compact">
      <form className="sheet-body stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api('/account', 'DELETE', { password }); navigate('/'); setUser(null); toast('Аккаунт удалён'); } catch (err) { fail(err); }
      }}>
        <p className="muted">Профиль, видео, комментарии и сообщения будут удалены безвозвратно. Для подтверждения введите пароль.</p>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Пароль" required />
        <button className="btn danger">Удалить навсегда</button>
      </form>
    </Sheet>
  );
}

function Blocked({ onClose }: { onClose: () => void }) {
  const { data, error, reload } = useLoad<{ users: UserCard[] }>('/account/blocked');
  const { fail } = useStore();
  return (
    <Sheet title="Чёрный список" onClose={onClose}>
      <div className="sheet-body">
        {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : !data.users.length ? <p className="muted center-text">Вы никого не заблокировали</p> :
          data.users.map((u) => <UserRow key={u.id} user={u} extra={<button className="btn small" onClick={async (e) => {
            e.preventDefault();
            try { await api(`/users/${u.username}/block`, 'DELETE'); reload(); } catch (err) { fail(err); }
          }}>Разблокировать</button>} />)}
      </div>
    </Sheet>
  );
}

export function History() {
  const { data, error, reload } = useLoad<{ videos: Video[] }>('/videos/history');
  const { fail } = useStore();
  return (
    <div className="page">
      <PageHeader title="История просмотров">
        {!!data?.videos.length && <button className="btn small" onClick={async () => { try { await api('/videos/history', 'DELETE'); reload(); } catch (e) { fail(e); } }}>Очистить</button>}
      </PageHeader>
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Spinner /> : data.videos.length ? <VideoGrid videos={data.videos} /> : <Empty icon={<HistoryIcon />} title="История пуста" />}
    </div>
  );
}
