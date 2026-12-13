import { Bell, House, LogIn, Plus, Search as SearchIcon, Send, Shield, User, Inbox as InboxIcon, Settings as SettingsIcon } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Avatar, Verified } from './components/ui';
import { useStore } from './lib/store';
import { Admin } from './pages/Admin';
import { AuthPage, Forgot, Reset } from './pages/Auth';
import { Chat } from './pages/Chat';
import { Home } from './pages/Home';
import { Inbox } from './pages/Inbox';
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
  const { user, unread } = useStore();
  const { pathname } = useLocation();
  useEffect(() => { document.querySelector('main')?.scrollTo(0, 0); }, [pathname]);
  const bare = /^\/(login|register|forgot|reset)/.test(pathname);
  const immersive = pathname.startsWith('/messages/') || pathname.startsWith('/v/') || pathname === '/upload';
  const inbox = pathname.startsWith('/notifications') || pathname.startsWith('/messages');

  return (
    <div className={`shell ${bare ? 'bare' : ''} ${immersive ? 'immersive' : ''}`}>
      {!bare && (
        <aside className="sidebar">
          <Link to="/" className="logo"><img src="/icon.svg" alt="" width={34} height={34} /><span>vibe</span></Link>
          <nav>
            <NavLink to="/" end><House /><span>Главная</span></NavLink>
            <NavLink to="/search"><SearchIcon /><span>Поиск</span></NavLink>
            <NavLink to="/notifications"><i><Bell /><Count n={unread.notifications} /></i><span>Уведомления</span></NavLink>
            <NavLink to="/messages"><i><Send /><Count n={unread.messages} /></i><span>Сообщения</span></NavLink>
            <NavLink to={user ? `/@${user.username}` : '/me'}>{user ? <Avatar user={user} size={24} /> : <User />}<span>Профиль</span></NavLink>
            {user && <NavLink to="/settings"><SettingsIcon /><span>Настройки</span></NavLink>}
            {user?.is_admin && <NavLink to="/admin"><Shield /><span>Админ-панель</span></NavLink>}
          </nav>
          <Link to="/upload" className="btn primary publish"><Plus /><span>Опубликовать</span></Link>
          {user ? (
            <Link to={`/@${user.username}`} className="side-user"><Avatar user={user} size={36} /><span><b>{user.display_name} <Verified on={user.is_verified} /></b><small>@{user.username}</small></span></Link>
          ) : <Link to="/login" className="btn publish"><LogIn size={18} /><span>Войти</span></Link>}
        </aside>
      )}

      <main>
        <Routes>
          <Route path="/" element={<Home />} />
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
          <NavLink to="/" end><House /><span>Главная</span></NavLink>
          <NavLink to="/search"><SearchIcon /><span>Поиск</span></NavLink>
          <Link to="/upload" className="create" aria-label="Опубликовать"><span><Plus strokeWidth={3} /></span></Link>
          <Link to="/notifications" className={inbox ? 'active' : ''}><i><InboxIcon /><Count n={unread.notifications + unread.messages} /></i><span>Входящие</span></Link>
          <NavLink to={user ? `/@${user.username}` : '/me'}><User /><span>Профиль</span></NavLink>
        </nav>
      )}
    </div>
  );
}
