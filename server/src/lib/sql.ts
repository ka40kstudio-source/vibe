// Общие фрагменты запросов. $1 всегда — id текущего пользователя (или null).
export const USER_CARD = `u.id, u.username, u.display_name, u.is_verified,
  CASE WHEN u.avatar_key IS NULL THEN NULL ELSE '/media/avatar/' || u.id || '?v=' || right(u.avatar_key, 12) END AS avatar`;

export const VIDEO_COLUMNS = `v.id, v.description, v.music, v.track_id, v.width, v.height, v.duration, v.visibility, v.allow_comments,
  v.views_count, v.likes_count, v.comments_count, v.saves_count, v.reposts_count, v.created_at,
  '/media/video/' || v.id AS url, '/media/cover/' || v.id AS cover,
  json_build_object('id', u.id, 'username', u.username, 'display_name', u.display_name, 'is_verified', u.is_verified,
    'avatar', CASE WHEN u.avatar_key IS NULL THEN NULL ELSE '/media/avatar/' || u.id || '?v=' || right(u.avatar_key, 12) END) AS author,
  EXISTS (SELECT 1 FROM likes x WHERE x.user_id = $1 AND x.video_id = v.id) AS liked,
  EXISTS (SELECT 1 FROM saves x WHERE x.user_id = $1 AND x.video_id = v.id) AS saved,
  EXISTS (SELECT 1 FROM reposts x WHERE x.user_id = $1 AND x.video_id = v.id) AS reposted,
  (SELECT CASE WHEN f.accepted THEN 'following' ELSE 'requested' END FROM follows f WHERE f.follower_id = $1 AND f.followee_id = u.id) AS follow_state`;

export const VIDEO_FROM = `FROM videos v JOIN users u ON u.id = v.author_id`;
export const VISIBLE = `can_view($1, v.author_id, v.visibility)`;
