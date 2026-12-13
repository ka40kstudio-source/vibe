const compact = new Intl.NumberFormat('ru', { notation: 'compact', maximumFractionDigits: 1 });
export const num = (n: number) => compact.format(n);

export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'только что';
  if (s < 3600) return `${Math.floor(s / 60)} мин`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч`;
  if (s < 604800) return `${Math.floor(s / 86400)} дн`;
  return new Date(iso).toLocaleDateString('ru', { day: 'numeric', month: 'short' });
}
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('ru', { day: 'numeric', month: 'long' });
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Настройки устройства; хранилище может быть недоступно в приватном режиме. */
export const prefs = {
  get<T>(key: string, fallback: T): T {
    try { const v = localStorage.getItem(`vibe.${key}`); return v === null ? fallback : (JSON.parse(v) as T); } catch { return fallback; }
  },
  set(key: string, value: unknown) {
    try { localStorage.setItem(`vibe.${key}`, JSON.stringify(value)); } catch { /* ничего */ }
  },
};
