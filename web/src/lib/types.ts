export interface UserCard { id: string; username: string; display_name: string; is_verified: boolean; avatar: string | null; follow_state?: FollowState; followers?: number }
export type FollowState = 'following' | 'requested' | null;
export interface Me extends UserCard {
  email: string; bio: string; is_admin: boolean; is_private: boolean; show_liked: boolean; keep_history: boolean;
  allow_messages: 'everyone' | 'friends' | 'nobody'; notify: Partial<Record<string, boolean>>; verification_requested_at: string | null;
}
export interface Profile extends UserCard {
  bio: string; is_private: boolean; followers: number; following: number; likes: number; follows_me: boolean;
  blocked_by_me: boolean; can_view: boolean; can_message: boolean;
}
export interface Video {
  id: string; description: string; music: string; track_id: string | null; width: number; height: number; duration: number;
  visibility: 'public' | 'followers' | 'private'; allow_comments: boolean; created_at: string; url: string; cover: string; author: UserCard;
  views_count: number; likes_count: number; comments_count: number; saves_count: number; reposts_count: number;
  liked: boolean; saved: boolean; reposted: boolean; follow_state: FollowState; reposted_by?: string | null;
}
export interface Comment { id: string; parent_id: string | null; body: string; likes_count: number; liked: boolean; created_at: string; author: UserCard }
export interface Message {
  id: string; sender_id: string; recipient_id: string; body: string; media_type: 'image' | 'video' | null; media_url: string | null;
  created_at: string; read_at: string | null; video_id: string | null; video?: Video | null;
}
export interface Conversation { peer: UserCard; body: string; media_type: string | null; video_id: string | null; created_at: string; sender_id: string; unread: number }
export interface Notice {
  id: string; type: 'follow' | 'follow_request' | 'follow_accept' | 'like' | 'comment' | 'reply' | 'mention' | 'repost' | 'message';
  created_at: string; read_at: string | null; video_id: string | null; actor: UserCard; comment: string | null; cover: string | null;
}
export interface Tag { tag: string; videos: number; views: number }
export interface Track { id: string; title: string; artist: string; duration: number; uploader_id: string; uploader: string; url: string; uses: number }
export interface Story { id: string; kind: 'image' | 'video'; url: string; duration: number; caption: string; created_at: string; seen: boolean; views: number | null }
export interface StoryGroup { author: UserCard; own: boolean; stories: Story[] }
