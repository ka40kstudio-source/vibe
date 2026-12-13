import { Lock, Play } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { num } from '../lib/format';
import type { Video } from '../lib/types';

export function VideoGrid({ videos }: { videos: Video[] }) {
  const navigate = useNavigate();
  return (
    <div className="grid">
      {videos.map((v, index) => (
        <button key={v.id} className="tile" onClick={() => navigate(`/v/${v.id}`, { state: { videos, index } })} aria-label={v.description || 'Видео'}>
          <img src={v.cover} alt="" loading="lazy" decoding="async" />
          <span className="tile-meta"><Play size={13} fill="currentColor" /> {num(v.views_count)}</span>
          {v.visibility !== 'public' && <Lock className="tile-lock" size={15} />}
        </button>
      ))}
    </div>
  );
}
