import { ArrowLeft, VideoOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Feed } from '../components/Feed';
import { Empty, Spinner } from '../components/ui';
import { api } from '../lib/api';
import type { Video } from '../lib/types';

export function Viewer() {
  const { id } = useParams();
  const { state } = useLocation() as { state: { videos?: Video[]; index?: number } | null };
  const navigate = useNavigate();
  const [videos, setVideos] = useState<Video[] | null>(state?.videos ?? null);
  const update = useCallback((fn: (v: Video[]) => Video[]) => setVideos((p) => fn(p ?? [])), []);
  const [error, setError] = useState('');

  // Свежие данные ролика, с которого начали (или загрузка по прямой ссылке)
  useEffect(() => {
    api<{ video: Video }>(`/videos/${id}`)
      .then(({ video }) => setVideos((list) => (list ? list.map((v) => (v.id === video.id ? video : v)) : [video])))
      .catch((e) => setError(e.message));
  }, [id]);

  return (
    <div className="home">
      <button className="icon-btn glass back-float" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/'))} aria-label="Назад"><ArrowLeft /></button>
      {error && !videos ? <Empty icon={<VideoOff />} title={error} /> : !videos ? <Spinner /> : !videos.length ? <Empty icon={<VideoOff />} title="Видео удалено" /> : (
        <Feed videos={videos} setVideos={update} initialIndex={state?.index ?? 0} />
      )}
    </div>
  );
}
