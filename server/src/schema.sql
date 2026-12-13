-- Pulse: схема PostgreSQL. Идемпотентна: выполняется при каждом запуске сервера.
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  password_hash text NOT NULL,
  username citext NOT NULL UNIQUE CHECK (username::text ~ '^[a-zA-Z0-9_.]{3,24}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 40),
  bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 200),
  avatar_key text,
  is_verified boolean NOT NULL DEFAULT false,
  verification_requested_at timestamptz,
  is_admin boolean NOT NULL DEFAULT false,
  is_banned boolean NOT NULL DEFAULT false,
  is_private boolean NOT NULL DEFAULT false,
  allow_messages text NOT NULL DEFAULT 'everyone' CHECK (allow_messages IN ('everyone','friends','nobody')),
  show_liked boolean NOT NULL DEFAULT true,
  keep_history boolean NOT NULL DEFAULT true,
  notify jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

-- Файлы, ожидающие удаления из хранилища (заполняется триггерами при каскадном удалении)
CREATE TABLE IF NOT EXISTS file_garbage (key text PRIMARY KEY);

CREATE TABLE IF NOT EXISTS videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  music text NOT NULL DEFAULT '',
  video_key text NOT NULL,
  cover_key text NOT NULL,
  mime text NOT NULL,
  width int NOT NULL,
  height int NOT NULL,
  duration real NOT NULL CHECK (duration <= 181),
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','followers','private')),
  allow_comments boolean NOT NULL DEFAULT true,
  views_count int NOT NULL DEFAULT 0,
  likes_count int NOT NULL DEFAULT 0,
  comments_count int NOT NULL DEFAULT 0,
  saves_count int NOT NULL DEFAULT 0,
  reposts_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS videos_author ON videos(author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS videos_created ON videos(created_at DESC);

CREATE TABLE IF NOT EXISTS video_tags (
  video_id uuid NOT NULL REFERENCES videos ON DELETE CASCADE,
  tag text NOT NULL,
  PRIMARY KEY (video_id, tag)
);
CREATE INDEX IF NOT EXISTS video_tags_tag ON video_tags(tag);

CREATE TABLE IF NOT EXISTS likes (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  video_id uuid NOT NULL REFERENCES videos ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, video_id)
);
CREATE TABLE IF NOT EXISTS saves (LIKE likes INCLUDING DEFAULTS, PRIMARY KEY (user_id, video_id),
  FOREIGN KEY (user_id) REFERENCES users ON DELETE CASCADE, FOREIGN KEY (video_id) REFERENCES videos ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS reposts (LIKE likes INCLUDING DEFAULTS, PRIMARY KEY (user_id, video_id),
  FOREIGN KEY (user_id) REFERENCES users ON DELETE CASCADE, FOREIGN KEY (video_id) REFERENCES videos ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS likes_video ON likes(video_id);

-- Просмотры и история. viewer = id пользователя или анонимный идентификатор
CREATE TABLE IF NOT EXISTS views (
  viewer text NOT NULL,
  user_id uuid REFERENCES users ON DELETE CASCADE,
  video_id uuid NOT NULL REFERENCES videos ON DELETE CASCADE,
  watched real NOT NULL DEFAULT 0,
  hidden boolean NOT NULL DEFAULT false,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (viewer, video_id)
);
CREATE INDEX IF NOT EXISTS views_user ON views(user_id, viewed_at DESC);

CREATE TABLE IF NOT EXISTS follows (
  follower_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  followee_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  accepted boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);
CREATE INDEX IF NOT EXISTS follows_followee ON follows(followee_id);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES videos ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  parent_id uuid REFERENCES comments ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  likes_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_video ON comments(video_id, created_at);
CREATE TABLE IF NOT EXISTS comment_likes (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  comment_id uuid NOT NULL REFERENCES comments ON DELETE CASCADE,
  PRIMARY KEY (user_id, comment_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  media_key text,
  media_type text CHECK (media_type IN ('image','video')),
  video_id uuid REFERENCES videos ON DELETE SET NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS messages_pair ON messages(LEAST(sender_id,recipient_id), GREATEST(sender_id,recipient_id), created_at DESC);
CREATE INDEX IF NOT EXISTS messages_unread ON messages(recipient_id) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('follow','follow_request','like','comment','reply','mention','repost','message','follow_accept')),
  video_id uuid REFERENCES videos ON DELETE CASCADE,
  comment_id uuid REFERENCES comments ON DELETE CASCADE,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES users ON DELETE SET NULL,
  target_type text NOT NULL CHECK (target_type IN ('video','comment','user')),
  target_id uuid NOT NULL,
  reason text NOT NULL,
  details text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reporter_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS file_blobs (key text PRIMARY KEY, mime text NOT NULL, size bigint NOT NULL);
CREATE TABLE IF NOT EXISTS file_chunks (
  key text NOT NULL REFERENCES file_blobs ON DELETE CASCADE,
  seq int NOT NULL,
  data bytea NOT NULL,
  PRIMARY KEY (key, seq)
);

-- Коды подтверждения из писем (регистрация и вход)
CREATE TABLE IF NOT EXISTS email_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('register','login')),
  email citext NOT NULL,
  code_hash text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts int NOT NULL DEFAULT 0,
  sends int NOT NULL DEFAULT 0,
  sent_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS email_codes_email ON email_codes(email);

-- Музыка, загруженная пользователями
CREATE TABLE IF NOT EXISTS tracks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  artist text NOT NULL DEFAULT '' CHECK (char_length(artist) <= 80),
  media_key text NOT NULL,
  duration real NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tracks_created ON tracks(created_at DESC);
ALTER TABLE videos ADD COLUMN IF NOT EXISTS track_id uuid REFERENCES tracks ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS videos_track ON videos(track_id) WHERE track_id IS NOT NULL;

-- Истории живут 24 часа
CREATE TABLE IF NOT EXISTS stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('image','video')),
  media_key text NOT NULL,
  duration real NOT NULL,
  caption text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE INDEX IF NOT EXISTS stories_author ON stories(author_id, created_at);
CREATE INDEX IF NOT EXISTS stories_expires ON stories(expires_at);
CREATE TABLE IF NOT EXISTS story_views (
  story_id uuid NOT NULL REFERENCES stories ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (story_id, user_id)
);

-- Единое правило видимости видео, используется во всех запросах
CREATE OR REPLACE FUNCTION can_view(viewer uuid, author uuid, visibility text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(viewer = author, false)
    OR COALESCE((SELECT is_admin FROM users WHERE id = viewer), false)
    OR (
      NOT EXISTS (SELECT 1 FROM users WHERE id = author AND is_banned)
      AND NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker_id = author AND blocked_id = viewer) OR (blocker_id = viewer AND blocked_id = author))
      AND visibility <> 'private'
      AND (
        (visibility = 'public' AND NOT (SELECT is_private FROM users WHERE id = author))
        OR EXISTS (SELECT 1 FROM follows WHERE follower_id = viewer AND followee_id = author AND accepted)
      )
    )
$$;

-- Счётчики поддерживаются триггерами
CREATE OR REPLACE FUNCTION bump_video_counter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    EXECUTE format('UPDATE videos SET %I = %I + 1 WHERE id = $1', TG_ARGV[0], TG_ARGV[0]) USING NEW.video_id;
  ELSE
    EXECUTE format('UPDATE videos SET %I = %I - 1 WHERE id = $1', TG_ARGV[0], TG_ARGV[0]) USING OLD.video_id;
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER likes_count AFTER INSERT OR DELETE ON likes FOR EACH ROW EXECUTE FUNCTION bump_video_counter('likes_count');
CREATE OR REPLACE TRIGGER saves_count AFTER INSERT OR DELETE ON saves FOR EACH ROW EXECUTE FUNCTION bump_video_counter('saves_count');
CREATE OR REPLACE TRIGGER reposts_count AFTER INSERT OR DELETE ON reposts FOR EACH ROW EXECUTE FUNCTION bump_video_counter('reposts_count');
CREATE OR REPLACE TRIGGER comments_count AFTER INSERT OR DELETE ON comments FOR EACH ROW EXECUTE FUNCTION bump_video_counter('comments_count');

CREATE OR REPLACE FUNCTION bump_comment_likes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN UPDATE comments SET likes_count = likes_count + 1 WHERE id = NEW.comment_id;
  ELSE UPDATE comments SET likes_count = likes_count - 1 WHERE id = OLD.comment_id; END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER comment_likes_count AFTER INSERT OR DELETE ON comment_likes FOR EACH ROW EXECUTE FUNCTION bump_comment_likes();

CREATE OR REPLACE FUNCTION collect_garbage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb := to_jsonb(OLD); k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['video_key','cover_key','avatar_key','media_key'] LOOP
    IF r->>k IS NOT NULL THEN INSERT INTO file_garbage VALUES (r->>k) ON CONFLICT DO NOTHING; END IF;
  END LOOP;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER videos_garbage AFTER DELETE ON videos FOR EACH ROW EXECUTE FUNCTION collect_garbage();
CREATE OR REPLACE TRIGGER users_garbage AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION collect_garbage();
CREATE OR REPLACE TRIGGER messages_garbage AFTER DELETE ON messages FOR EACH ROW EXECUTE FUNCTION collect_garbage();
CREATE OR REPLACE TRIGGER tracks_garbage AFTER DELETE ON tracks FOR EACH ROW EXECUTE FUNCTION collect_garbage();
CREATE OR REPLACE TRIGGER stories_garbage AFTER DELETE ON stories FOR EACH ROW EXECUTE FUNCTION collect_garbage();

-- Если база размещена в Supabase: закрываем таблицы от его публичного REST API.
-- Сервер подключается владельцем таблиц и RLS не затрагивается.
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
