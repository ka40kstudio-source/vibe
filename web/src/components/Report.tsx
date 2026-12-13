import { useState } from 'react';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { Sheet } from './ui';

export const REASONS = { spam: 'Спам', abuse: 'Оскорбления и травля', violence: 'Насилие или опасные действия', adult: 'Контент 18+', copyright: 'Нарушение авторских прав', fraud: 'Мошенничество', other: 'Другое' };

export function Report({ type, id, onClose }: { type: 'video' | 'comment' | 'user'; id: string; onClose: () => void }) {
  const { toast, fail } = useStore();
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  return (
    <Sheet title="Пожаловаться" onClose={onClose} className="compact">
      <form className="sheet-body stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await api('/reports', 'POST', { target_type: type, target_id: id, reason, details }); toast('Жалоба отправлена модераторам'); onClose(); } catch (err) { fail(err); }
      }}>
        {Object.entries(REASONS).map(([k, v]) => (
          <label key={k} className="radio"><input type="radio" name="reason" checked={reason === k} onChange={() => setReason(k)} /> {v}</label>
        ))}
        <textarea value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Подробности (необязательно)" maxLength={500} rows={2} />
        <button className="btn primary" disabled={!reason}>Отправить</button>
      </form>
    </Sheet>
  );
}
