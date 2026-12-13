import '@fontsource-variable/manrope';
import '@fontsource-variable/exo-2/wght.css';
import '@fontsource-variable/exo-2/wght-italic.css';
import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { prefs } from './lib/format';
import { StoreProvider } from './lib/store';
import { applyTheme } from './pages/Settings';
import './styles.css';

applyTheme();
document.documentElement.classList.toggle('saver', prefs.get('saver', false));

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <div className="splash"><p>Что-то сломалось</p><button className="btn primary" onClick={() => location.reload()}>Перезагрузить</button></div> : this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
      <BrowserRouter>
        <StoreProvider><App /></StoreProvider>
      </BrowserRouter>
    </Boundary>
  </StrictMode>,
);
