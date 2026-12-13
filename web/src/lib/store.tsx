import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import type { Me } from './types';

interface Store {
  user: Me | null;
  ready: boolean;
  maxVideoMb: number;
  setUser: (u: Me | null) => void;
  unread: { notifications: number; messages: number };
  refreshUnread: () => void;
  toast: (text: string, kind?: 'ok' | 'error') => void;
  fail: (e: unknown) => void;
  /** true, если вошли; иначе отправляет на страницу входа */
  need: () => boolean;
}
const Ctx = createContext<Store>(null!);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [maxVideoMb, setMaxVideoMb] = useState(200);
  const [offline, setOffline] = useState(false);
  const [unread, setUnread] = useState({ notifications: 0, messages: 0 });
  const [toasts, setToasts] = useState<{ id: number; text: string; kind: string }[]>([]);
  const navigate = useNavigate();
  const location = useLocation();
  const here = useRef(location.pathname);
  here.current = location.pathname;

  const toast = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);
  const fail = useCallback((e: unknown) => toast(e instanceof Error ? e.message : 'Что-то пошло не так', 'error'), [toast]);

  const load = useCallback(() => {
    setOffline(false);
    api<{ user: Me | null; maxVideoMb: number }>('/auth/me').then((r) => { setUser(r.user); setMaxVideoMb(r.maxVideoMb); setReady(true); }).catch(() => setOffline(true));
  }, []);
  useEffect(load, [load]);

  const refreshUnread = useCallback(() => {
    api('/unread').then(setUnread).catch(() => {});
  }, []);

  const uid = user?.id;
  useEffect(() => {
    if (!uid) { setUnread({ notifications: 0, messages: 0 }); return; }
    refreshUnread();
    const es = new EventSource('/api/events');
    const emit = (name: string, e: MessageEvent) => window.dispatchEvent(new CustomEvent(`vibe:${name}`, { detail: JSON.parse(e.data) }));
    es.addEventListener('message', (e) => { emit('message', e as MessageEvent); refreshUnread(); });
    es.addEventListener('read', (e) => emit('read', e as MessageEvent));
    es.addEventListener('notification', (e) => {
      emit('notification', e as MessageEvent);
      refreshUnread();
      const { type } = JSON.parse((e as MessageEvent).data);
      if (type === 'message' && !here.current.startsWith('/messages/')) toast('Новое сообщение');
    });
    // После обрыва связи догоняем пропущенное
    es.addEventListener('open', refreshUnread);
    return () => es.close();
  }, [uid, refreshUnread, toast]);

  const need = useCallback(() => {
    if (user) return true;
    navigate('/login', { state: { from: here.current } });
    return false;
  }, [user, navigate]);

  const value = useMemo(() => ({ user, ready, maxVideoMb, setUser, unread, refreshUnread, toast, fail, need }), [user, ready, maxVideoMb, unread, refreshUnread, toast, fail, need]);

  return (
    <Ctx.Provider value={value}>
      {ready ? children : (
        <div className="splash">
          <img src="/logo.webp" alt="Pulse" width={120} height={120} />
          {offline && <><p>Сервер недоступен</p><button className="btn primary" onClick={load}>Повторить</button></>}
        </div>
      )}
      <div className="toasts" role="status">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
    </Ctx.Provider>
  );
}
