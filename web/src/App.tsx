import { Bell, CircleDashed, Clapperboard, House, LogIn, Music2, Plus, Search as SearchIcon, Send, Shield, User, Inbox as InboxIcon, Settings as SettingsIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { StoryComposer } from './components/Stories';
import { Avatar, Sheet } from './components/ui';
import { useStore } from './lib/store';
import { Admin } from './pages/Admin';
import { AuthPage, Forgot, Reset } from './pages/Auth';
import { Chat } from './pages/Chat';
import { Home } from './pages/Home';
import { Inbox } from './pages/Inbox';
import { Music, TrackPage } from './pages/Music';
import { Profile } from './pages/Profile';
import { Search, TagPage } from './pages/Search';
import { History, Settings } from './pages/Settings';
import { Upload } from './pages/Upload';
import { Viewer } from './pages/Viewer';

function Private({ children }: { children: ReactNode }) {
  const { user } = useStore();
  const from = useLocation().pathname;
  return user ? <>{children}</> : <Navigate to="/login" state={{ from }} replace />;
}

const Count = ({ n }: { n: number }) => (n > 0 ? <em className="badge">{n > 99 ? '99+' : n}</em> : null);

export function App() {
  const { user, unread, need } = useStore();
  const navigate = useNavigate();
  const [create, setCreate] = useState<'menu' | 'story' | null>(null);
  const openCreate = () => need() && setCreate('menu');
  const go = (to: string) => { setCreate(null); navigate(to); };
  const { pathname } = useLocation();
  useEffect(() => { document.querySelector('main')?.scrollTo(0, 0); }, [pathname]);
  const bare = /^\/(login|register|forgot|reset)/.test(pathname);
  const immersive = pathname.startsWith('/messages/') || pathname.startsWith('/v/') || pathname === '/upload';
  const inbox = pathname.startsWith('/notifications') || pathname.startsWith('/messages');

  return (
    <div className={`shell ${bare ? 'bare' : ''} ${immersive ? 'immersive' : ''}`}>
      {!bare && (
        <header className="topbar">
          <Link to="/" className="logo"><img src="/icon-64.png" alt="" width={36} height={36} /><span>PULSE</span></Link>
          <nav>
            <NavLink to="/" end><House /><span>Лента</span></NavLink>
            <NavLink to="/search"><SearchIcon /><span>Поиск</span></NavLink>
            <NavLink to="/music"><Music2 /><span>Музыка</span></NavLink>
            <NavLink to="/notifications"><i><Bell /><Count n={unread.notifications} /></i><span>Уведомления</span></NavLink>
            <NavLink to="/messages"><i><Send /><Count n={unread.messages} /></i><span>Сообщения</span></NavLink>
          </nav>
          <div className="top-actions">
            <button className="btn primary" onClick={openCreate}><Plus size={18} /><span>Создать</span></button>
            {user?.is_admin && <NavLink to="/admin" className="icon-btn" aria-label="Админ-панель" title="Админ-панель"><Shield /></NavLink>}
            {user && <NavLink to="/settings" className="icon-btn" aria-label="Настройки" title="Настройки"><SettingsIcon /></NavLink>}
            {user
              ? <Link to={`/@${user.username}`} aria-label="Профиль"><Avatar user={user} size={38} /></Link>
              : <Link to="/login" className="btn"><LogIn size={18} /><span>Войти</span></Link>}
          </div>
        </header>
      )}

      <main>
        <Routes>
          <Route path="/" element={<Home onStory={() => setCreate('story')} />} />
          <Route path="/music" element={<Music />} />
          <Route path="/music/:id" element={<TrackPage />} />
          <Route path="/v/:id" element={<Viewer />} />
          <Route path="/search" element={<Search />} />
          <Route path="/tag/:tag" element={<TagPage />} />
          <Route path="/login" element={<AuthPage key="login" mode="login" />} />
          <Route path="/register" element={<AuthPage key="register" mode="register" />} />
          <Route path="/forgot" element={<Forgot />} />
          <Route path="/reset" element={<Reset />} />
          <Route path="/upload" element={<Private><Upload /></Private>} />
          <Route path="/notifications" element={<Private><Inbox tab="notifications" /></Private>} />
          <Route path="/messages" element={<Private><Inbox tab="messages" /></Private>} />
          <Route path="/messages/:name" element={<Private><Chat key={pathname} /></Private>} />
          <Route path="/settings" element={<Private><Settings /></Private>} />
          <Route path="/history" element={<Private><History /></Private>} />
          <Route path="/admin" element={<Private><Admin /></Private>} />
          <Route path="/:handle" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {!bare && !immersive && (
        <nav className="bottom-nav">
          <NavLink to="/" end><House /><span>Лента</span></NavLink>
          <NavLink to="/search"><SearchIcon /><span>Поиск</span></NavLink>
          <NavLink to="/music"><Music2 /><span>Музыка</span></NavLink>
          <button className="create" onClick={openCreate} aria-label="Создать"><span><Plus strokeWidth={3} /></span></button>
          <Link to="/notifications" className={inbox ? 'active' : ''}><i><InboxIcon /><Count n={unread.notifications + unread.messages} /></i><span>Входящие</span></Link>
          <NavLink to={user ? `/@${user.username}` : '/me'}><User /><span>Профиль</span></NavLink>
        </nav>
      )}
      {create === 'menu' && (
        <Sheet title="Создать" onClose={() => setCreate(null)} className="compact">
          <div className="sheet-body actions-list">
            <button onClick={() => go('/upload')}><Clapperboard /> Видео</button>
            <button onClick={() => setCreate('story')}><CircleDashed /> История на 24 часа</button>
            <button onClick={() => go('/music?add=1')}><Music2 /> Добавить музыку</button>
          </div>
        </Sheet>
      )}
      {create === 'story' && <StoryComposer onClose={() => setCreate(null)} />}
    </div>
  );
}
