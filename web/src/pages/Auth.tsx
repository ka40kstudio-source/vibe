import { Check, Eye, EyeOff, Loader2, MailCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import type { Me } from '../lib/types';

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-card">
        <Link to="/" className="logo big" aria-label="Pulse"><img src="/logo.webp" alt="" width={132} height={132} /></Link>
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

function Password({ value, onChange, placeholder = 'Пароль', autoComplete }: { value: string; onChange: (v: string) => void; placeholder?: string; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="password">
      <input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoComplete={autoComplete} required />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Скрыть пароль' : 'Показать пароль'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
    </div>
  );
}

function useSubmit(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return {
    busy, error,
    submit: async (e: FormEvent) => {
      e.preventDefault();
      setBusy(true); setError('');
      try { await fn(); } catch (err: any) { setError(err.message); }
      setBusy(false);
    },
  };
}
const Submit = ({ busy, children }: { busy: boolean; children: ReactNode }) => (
  <button className="btn primary wide" disabled={busy}>{busy ? <Loader2 className="spin" size={20} /> : children}</button>
);

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { user, setUser } = useStore();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const [f, setF] = useState({ login: '', email: '', username: '', display_name: '', password: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const [free, setFree] = useState<boolean | null>(null);

  useEffect(() => {
    setFree(null);
    if (mode !== 'register' || f.username.length < 3) return;
    const t = setTimeout(() => api(`/auth/username/${encodeURIComponent(f.username)}`).then((r) => setFree(r.available)).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [f.username, mode]);

  const [pending, setPending] = useState<{ challenge: string; email: string } | null>(null);
  const { busy, error, submit } = useSubmit(async () => {
    const r = await api(`/auth/${mode}`, 'POST', mode === 'login' ? { login: f.login, password: f.password } : f);
    if (r.challenge) return setPending(r);
    setUser(r.user);
    navigate(from, { replace: true });
  });

  if (user) return <Navigate to={from} replace />;
  if (pending) return <Code pending={pending} onBack={() => setPending(null)} onDone={(u) => { setUser(u); navigate(from, { replace: true }); }} />;
  return (
    <Shell title={mode === 'login' ? 'С возвращением' : 'Создайте аккаунт'} subtitle={mode === 'login' ? 'Войдите, чтобы продолжить смотреть и публиковать' : 'Это займёт меньше минуты'}>
      <form className="stack" onSubmit={submit}>
        {mode === 'login' ? (
          <input value={f.login} onChange={set('login')} placeholder="Email или @username" aria-label="Email или имя пользователя" autoComplete="username" autoCapitalize="none" required />
        ) : (
          <>
            <input value={f.display_name} onChange={set('display_name')} placeholder="Имя" aria-label="Имя" maxLength={40} autoComplete="name" required />
            <div>
              <input value={f.username} onChange={(e) => setF((s) => ({ ...s, username: e.target.value.replace(/[^a-zA-Z0-9_.]/g, '') }))} placeholder="@username" aria-label="Имя пользователя" minLength={3} maxLength={24} autoCapitalize="none" required />
              {free !== null && <small className={free ? 'ok' : 'err'}>{free ? <><Check size={13} /> Имя свободно</> : 'Имя занято или недопустимо'}</small>}
            </div>
            <input type="email" value={f.email} onChange={set('email')} placeholder="Email" aria-label="Email" autoComplete="email" required />
          </>
        )}
        <Password value={f.password} onChange={(password) => setF((s) => ({ ...s, password }))} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder={mode === 'login' ? 'Пароль' : 'Пароль (от 8 символов)'} />
        {error && <p className="form-error" role="alert">{error}</p>}
        <Submit busy={busy}>{mode === 'login' ? 'Войти' : 'Зарегистрироваться'}</Submit>
      </form>
      {mode === 'login' && <Link to="/forgot" className="link">Забыли пароль?</Link>}
      <p className="switch">
        {mode === 'login' ? 'Нет аккаунта?' : 'Уже есть аккаунт?'}{' '}
        <Link to={mode === 'login' ? '/register' : '/login'} state={{ from }}>{mode === 'login' ? 'Зарегистрироваться' : 'Войти'}</Link>
      </p>
      <Link to="/" className="link muted">Смотреть без входа</Link>
    </Shell>
  );
}

function Code({ pending, onBack, onDone }: { pending: { challenge: string; email: string }; onBack: () => void; onDone: (u: Me) => void }) {
  const { toast, fail } = useStore();
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(30);
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const { busy, error, submit } = useSubmit(async () => onDone((await api('/auth/verify', 'POST', { challenge: pending.challenge, code })).user));
  return (
    <Shell title="Введите код" subtitle={`Мы отправили 6 цифр на ${pending.email}. Проверьте и папку «Спам».`}>
      <form className="stack" onSubmit={submit}>
        <input className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="000000" aria-label="Код из письма" autoFocus required />
        {error && <p className="form-error" role="alert">{error}</p>}
        <Submit busy={busy}>Подтвердить</Submit>
      </form>
      <button className="link" disabled={wait > 0} onClick={async () => {
        try { await api('/auth/resend', 'POST', { challenge: pending.challenge }); toast('Отправили новый код'); setWait(30); } catch (e) { fail(e); }
      }}>{wait ? `Отправить ещё раз через ${wait} с` : 'Отправить ещё раз'}</button>
      <button className="link muted" onClick={onBack}>Назад</button>
    </Shell>
  );
}

export function Forgot() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, submit } = useSubmit(async () => { await api('/auth/forgot', 'POST', { email }); setSent(true); });
  return (
    <Shell title="Восстановление пароля" subtitle={sent ? `Если аккаунт ${email} существует, мы отправили на него ссылку. Она действует один час.` : 'Пришлём ссылку для смены пароля'}>
      {sent ? <MailCheck size={48} className="accent" /> : (
        <form className="stack" onSubmit={submit}>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" required />
          {error && <p className="form-error">{error}</p>}
          <Submit busy={busy}>Отправить ссылку</Submit>
        </form>
      )}
      <Link to="/login" className="link">Вернуться ко входу</Link>
    </Shell>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const [password, setPassword] = useState('');
  const { setUser, toast } = useStore();
  const navigate = useNavigate();
  const { busy, error, submit } = useSubmit(async () => {
    await api('/auth/reset', 'POST', { token: params.get('token') ?? '', password });
    setUser(null);
    toast('Пароль изменён. Войдите с новым паролем');
    navigate('/login');
  });
  return (
    <Shell title="Новый пароль" subtitle="Не менее 8 символов">
      <form className="stack" onSubmit={submit}>
        <Password value={password} onChange={setPassword} autoComplete="new-password" placeholder="Новый пароль" />
        {error && <p className="form-error">{error}</p>}
        <Submit busy={busy}>Сохранить пароль</Submit>
      </form>
      <Link to="/forgot" className="link">Запросить новую ссылку</Link>
    </Shell>
  );
}
