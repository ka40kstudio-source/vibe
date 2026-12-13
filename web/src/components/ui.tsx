import { BadgeCheck, ChevronLeft, Loader2, User, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { num } from '../lib/format';
import { useStore } from '../lib/store';
import type { FollowState, UserCard } from '../lib/types';

export function Avatar({ user, size = 44 }: { user: Pick<UserCard, 'avatar' | 'display_name'>; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {user.avatar ? <img src={user.avatar} alt="" loading="lazy" decoding="async" /> : user.display_name ? user.display_name.trim()[0]?.toUpperCase() : <User />}
    </span>
  );
}
export const Verified = ({ on, size = 15 }: { on?: boolean; size?: number }) =>
  on ? <BadgeCheck className="verified" size={size} aria-label="Подтверждённый аккаунт" /> : null;

export const Spinner = () => <div className="center"><Loader2 className="spin" size={30} aria-label="Загрузка" /></div>;

export function Empty({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

export function PageHeader({ title, back = true, children }: { title: ReactNode; back?: boolean; children?: ReactNode }) {
  const navigate = useNavigate();
  return (
    <header className="page-header">
      {back ? (
        <button className="icon-btn" aria-label="Назад" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/'))}><ChevronLeft /></button>
      ) : <span className="icon-btn" />}
      <h1>{title}</h1>
      <div className="header-actions">{children}</div>
    </header>
  );
}

/** Шторка снизу на телефоне, окно по центру на компьютере. */
export function Sheet({ title, onClose, children, className = '' }: { title: ReactNode; onClose: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className="overlay" onClick={onClose}>
      <div className={`sheet ${className}`} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть"><X /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Confirm({ title, text, action, onConfirm, onClose }: { title: string; text: string; action: string; onConfirm: () => Promise<unknown> | void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const { fail } = useStore();
  return (
    <Sheet title={title} onClose={onClose} className="compact">
      <div className="sheet-body stack">
        <p className="muted">{text}</p>
        <button className="btn danger" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await onConfirm(); onClose(); } catch (e) { fail(e); setBusy(false); }
        }}>{action}</button>
        <button className="btn" onClick={onClose}>Отмена</button>
      </div>
    </Sheet>
  );
}

export function FollowButton({ username, state, onChange, small }: { username: string; state: FollowState | undefined; onChange: (s: FollowState) => void; small?: boolean }) {
  const { user, need, fail } = useStore();
  const [busy, setBusy] = useState(false);
  if (user?.username === username) return null;
  return (
    <button
      className={`btn ${state ? '' : 'primary'} ${small ? 'small' : ''}`}
      disabled={busy}
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!need()) return;
        setBusy(true);
        try { onChange((await api(`/users/${username}/follow`, state ? 'DELETE' : 'PUT')).follow_state); } catch (err) { fail(err); }
        setBusy(false);
      }}
    >
      {state === 'following' ? 'Вы подписаны' : state === 'requested' ? 'Запрошено' : 'Подписаться'}
    </button>
  );
}

export function UserRow({ user, extra }: { user: UserCard; extra?: ReactNode }) {
  const [state, setState] = useState(user.follow_state ?? null);
  return (
    <Link className="row" to={`/@${user.username}`}>
      <Avatar user={user} size={48} />
      <div className="row-main">
        <b>{user.display_name} <Verified on={user.is_verified} /></b>
        <span className="muted">@{user.username}{user.followers !== undefined && ` · ${num(user.followers)} подп.`}</span>
      </div>
      {extra !== undefined ? extra : <FollowButton small username={user.username} state={state} onChange={setState} />}
    </Link>
  );
}

/** Текст со ссылками на #теги и @пользователей. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(#[\p{L}\p{N}_]+|@[a-zA-Z0-9_.]{3,24})/gu).map((part, i) => {
        if (part.startsWith('#')) return <Link key={i} className="tag-link" to={`/tag/${encodeURIComponent(part.slice(1).toLowerCase())}`}>{part}</Link>;
        if (part.startsWith('@')) return <Link key={i} className="tag-link" to={`/${part.replace(/\.+$/, '')}`}>{part}</Link>;
        return part;
      })}
    </>
  );
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting">
      <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Загрузка данных с отменой и повтором. */
export function useLoad<T>(url: string | null) {
  const [state, setState] = useState<{ url: string | null; data?: T; error?: string }>({ url });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    const ac = new AbortController();
    api<T>(url, 'GET', undefined, ac.signal)
      .then((data) => !ac.signal.aborted && setState({ url, data }))
      .catch((e) => {
        // Неудачное фоновое обновление не стирает уже показанные данные
        if (!ac.signal.aborted) setState((s) => (s.url === url && s.data ? s : { url, error: e.message }));
      });
    return () => ac.abort();
  }, [url, tick]);
  const fresh = state.url === url ? state : { data: undefined, error: undefined };
  return {
    data: fresh.data,
    error: fresh.error,
    reload: () => setTick((t) => t + 1),
    setData: (fn: (d: T) => T) => setState((s) => (s.data ? { ...s, data: fn(s.data) } : s)),
  };
}

export function LoadError({ error, retry }: { error: string; retry: () => void }) {
  return <Empty icon={<X />} title={error}><button className="btn" onClick={retry}>Повторить</button></Empty>;
}
