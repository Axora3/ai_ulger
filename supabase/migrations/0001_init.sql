-- AI Үлгэр — initial schema (PostgreSQL 15+ / PGlite compatible)
-- Мөнгөн дүн: integer MNT. Бүх цаг: timestamptz (UTC).

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── Identity & security ─────────────────────────
CREATE TABLE roles (
  code text PRIMARY KEY,
  name text NOT NULL,
  description text,
  is_admin boolean NOT NULL DEFAULT false
);

CREATE TABLE permissions (
  code text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE role_permissions (
  role_code text NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  email_lower text UNIQUE,
  phone text UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  avatar_url text,
  role_code text NOT NULL REFERENCES roles(code) DEFAULT 'USER',
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','BLOCKED','DELETED')),
  email_verified_at timestamptz,
  phone_verified_at timestamptz,
  totp_secret_enc text,
  totp_enabled_at timestamptz,
  totp_last_step bigint,
  referral_code text UNIQUE,
  referred_by uuid REFERENCES profiles(id),
  deletion_requested_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_contact_present CHECK (email_lower IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX idx_profiles_role ON profiles(role_code);
CREATE INDEX idx_profiles_created ON profiles(created_at);

CREATE TABLE user_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  credential_hash text NOT NULL UNIQUE,
  name text NOT NULL,
  browser text NOT NULL DEFAULT 'Тодорхойгүй',
  os text NOT NULL DEFAULT 'Тодорхойгүй',
  device_type text NOT NULL DEFAULT 'desktop' CHECK (device_type IN ('desktop','mobile','tablet','tv','other')),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_devices_user_active ON user_devices(user_id) WHERE revoked_at IS NULL;

CREATE TABLE user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  device_id uuid REFERENCES user_devices(id) ON DELETE SET NULL,
  token_hash text NOT NULL UNIQUE,
  ip_hash text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX idx_sessions_user ON user_sessions(user_id);
CREATE INDEX idx_sessions_device ON user_sessions(device_id);

CREATE TABLE auth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('EMAIL_VERIFY','PASSWORD_RESET','PHONE_VERIFY')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_auth_tokens_user ON auth_tokens(user_id, purpose);

CREATE TABLE login_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  email_or_phone text,
  device_id uuid REFERENCES user_devices(id) ON DELETE SET NULL,
  success boolean NOT NULL,
  failure_reason text,
  ip_hash text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_login_events_user ON login_events(user_id, created_at DESC);

CREATE TABLE security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  severity text NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO','LOW','MEDIUM','HIGH','CRITICAL')),
  ip_hash text,
  user_agent text,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_security_events_created ON security_events(created_at DESC);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  summary text,
  reason text,
  before_state jsonb,
  after_state jsonb,
  correlation_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);

-- ───────────────────────── Content ─────────────────────────
CREATE TABLE genres (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  sort_order integer NOT NULL DEFAULT 0
);

CREATE TABLE movies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  original_title text,
  description text NOT NULL DEFAULT '',
  type text NOT NULL DEFAULT 'MOVIE' CHECK (type IN ('MOVIE','SERIES')),
  release_date date,
  production_year integer,
  original_language text NOT NULL DEFAULT 'mn',
  age_rating text NOT NULL DEFAULT '0+',
  duration_seconds integer,
  poster_url text,
  backdrop_url text,
  trailer_url text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','HIDDEN','ARCHIVED')),
  access_type text NOT NULL DEFAULT 'PAID' CHECK (access_type IN ('FREE','PAID')),
  price_mnt integer NOT NULL DEFAULT 3900 CHECK (price_mnt >= 0),
  premium_included boolean NOT NULL DEFAULT true,
  is_coming_soon boolean NOT NULL DEFAULT false,
  coming_soon_at timestamptz,
  is_featured boolean NOT NULL DEFAULT false,
  hero_tagline text,
  intro_start_seconds integer,
  intro_end_seconds integer,
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  deleted_at timestamptz,
  CONSTRAINT movies_intro_range CHECK (intro_start_seconds IS NULL OR intro_end_seconds IS NULL OR intro_end_seconds > intro_start_seconds)
);
CREATE INDEX idx_movies_status ON movies(status) WHERE deleted_at IS NULL;
CREATE INDEX idx_movies_release ON movies(release_date DESC);

CREATE TABLE movie_genres (
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  genre_id uuid NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, genre_id)
);

CREATE TABLE tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL
);

CREATE TABLE content_tags (
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, tag_id)
);

CREATE TABLE seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  season_number integer NOT NULL CHECK (season_number > 0),
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (movie_id, season_number)
);

CREATE TABLE video_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  episode_id uuid,
  kind text NOT NULL DEFAULT 'HLS' CHECK (kind IN ('HLS','MP4')),
  storage_provider text NOT NULL DEFAULT 'LOCAL' CHECK (storage_provider IN ('LOCAL','R2')),
  storage_key text NOT NULL,
  hls_master_key text,
  duration_seconds numeric(10,2),
  width integer,
  height integer,
  status text NOT NULL DEFAULT 'READY' CHECK (status IN ('PROCESSING','READY','FAILED')),
  source_filename text,
  checksum text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_video_assets_movie ON video_assets(movie_id);

CREATE TABLE episodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  episode_number integer NOT NULL CHECK (episode_number > 0),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  duration_seconds integer,
  video_asset_id uuid REFERENCES video_assets(id) ON DELETE SET NULL,
  is_free boolean NOT NULL DEFAULT false,
  intro_start_seconds integer,
  intro_end_seconds integer,
  status text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT','PUBLISHED','HIDDEN')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (season_id, episode_number)
);

CREATE TABLE video_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_asset_id uuid NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  name text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  bandwidth integer NOT NULL,
  playlist_key text NOT NULL,
  UNIQUE (video_asset_id, name)
);

CREATE TABLE subtitles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_asset_id uuid NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  language text NOT NULL DEFAULT 'mn',
  label text NOT NULL DEFAULT 'Монгол',
  storage_key text NOT NULL,
  format text NOT NULL DEFAULT 'vtt' CHECK (format IN ('vtt')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trailers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  url text NOT NULL,
  label text NOT NULL DEFAULT 'Трейлер',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subtitle text,
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  image_url text,
  cta_label text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE collection_items (
  collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, movie_id)
);

CREATE TABLE content_rights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  rights_owner text NOT NULL,
  license_status text NOT NULL CHECK (license_status IN ('OWNED_ORIGINAL','LICENSED','TEST_ONLY','UNVERIFIED')),
  source text,
  commercial_use_permitted boolean NOT NULL DEFAULT false,
  territory text NOT NULL DEFAULT 'Mongolia',
  license_expires_at date,
  evidence_ref text,
  ai_generated_disclosure text,
  approved_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── Payments & access ─────────────────────────
CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  is_visible boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE plan_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  price_mnt integer NOT NULL CHECK (price_mnt >= 0),
  duration_days integer NOT NULL CHECK (duration_days > 0),
  currency text NOT NULL DEFAULT 'MNT' CHECK (currency = 'MNT'),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  discount_type text NOT NULL CHECK (discount_type IN ('PERCENT','FIXED')),
  discount_value integer NOT NULL CHECK (discount_value > 0),
  applies_to text NOT NULL DEFAULT 'ALL' CHECK (applies_to IN ('ALL','SINGLE_MOVIE','PREMIUM')),
  max_uses integer CHECK (max_uses IS NULL OR max_uses > 0),
  used_count integer NOT NULL DEFAULT 0,
  per_user_limit integer NOT NULL DEFAULT 1 CHECK (per_user_limit > 0),
  min_amount_mnt integer NOT NULL DEFAULT 0,
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('SINGLE_MOVIE','PREMIUM')),
  plan_id uuid REFERENCES plans(id) ON DELETE SET NULL,
  movie_id uuid REFERENCES movies(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'AWAITING_PAYMENT' CHECK (status IN (
    'CREATED','AWAITING_PAYMENT','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','EXPIRED','CANCELLED',
    'REFUND_REQUESTED','REFUND_APPROVED','REFUND_REJECTED','REFUNDED')),
  amount_mnt integer NOT NULL CHECK (amount_mnt >= 0),
  discount_mnt integer NOT NULL DEFAULT 0 CHECK (discount_mnt >= 0),
  total_mnt integer NOT NULL CHECK (total_mnt >= 0),
  currency text NOT NULL DEFAULT 'MNT' CHECK (currency = 'MNT'),
  transaction_code text NOT NULL UNIQUE,
  purpose text NOT NULL DEFAULT 'SELF' CHECK (purpose IN ('SELF','GIFT')),
  duration_days integer NOT NULL CHECK (duration_days > 0),
  price_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  bank_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  coupon_id uuid REFERENCES coupons(id) ON DELETE SET NULL,
  coupon_code text,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  expires_at timestamptz NOT NULL,
  approved_at timestamptz,
  rejected_at timestamptz,
  cancelled_at timestamptz,
  refund_requested_at timestamptz,
  refunded_at timestamptz,
  CONSTRAINT orders_total_check CHECK (total_mnt = amount_mnt - discount_mnt),
  CONSTRAINT orders_movie_required CHECK (type <> 'SINGLE_MOVIE' OR movie_id IS NOT NULL)
);
CREATE UNIQUE INDEX idx_orders_idempotency ON orders(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_orders_user ON orders(user_id, created_at DESC);
CREATE INDEX idx_orders_status ON orders(status, created_at DESC);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  amount_mnt integer NOT NULL CHECK (amount_mnt > 0),
  method text NOT NULL DEFAULT 'BANK_TRANSFER' CHECK (method = 'BANK_TRANSFER'),
  bank_transaction_ref text,
  sender_name text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_payments_bank_ref ON payments(upper(bank_transaction_ref)) WHERE bank_transaction_ref IS NOT NULL;

CREATE TABLE payment_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES payments(id) ON DELETE CASCADE,
  storage_key text NOT NULL,
  original_filename text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  sha256 text NOT NULL UNIQUE,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payment_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  reviewer_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  decision text NOT NULL CHECK (decision IN ('APPROVED','REJECTED')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('MOVIE','PREMIUM')),
  movie_id uuid REFERENCES movies(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entitlements_movie_check CHECK ((type = 'MOVIE' AND movie_id IS NOT NULL) OR (type = 'PREMIUM' AND movie_id IS NULL))
);
-- Нэг order → нэг entitlement мөр (idempotency). Сунгалт бүр шинэ мөр үүсгэж,
-- хугацаа нь өмнөх хамгийн их дуусах хугацаанаас үргэлжилнэ. Ингэснээр
-- нэг order-ийн refund нь бусад бие даасан худалдан авалтын эрхийг хөндөхгүй.
CREATE UNIQUE INDEX idx_entitlements_order_type ON entitlements(order_id, type);
CREATE INDEX idx_entitlements_user ON entitlements(user_id, expires_at DESC);

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','APPROVED','REJECTED','REFUNDED')),
  reviewed_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  review_note text,
  bank_refund_ref text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  refunded_at timestamptz
);
CREATE UNIQUE INDEX idx_refunds_active_order ON refunds(order_id) WHERE status IN ('REQUESTED','APPROVED');

CREATE TABLE coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  discount_mnt integer NOT NULL CHECK (discount_mnt >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_coupon_redemptions_user ON coupon_redemptions(coupon_id, user_id);

-- Захиалгын мөрүүд (нэг захиалгад нэг item; тайлан/баримт бичигт зориулсан snapshot)
CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('MOVIE','PLAN')),
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  plan_id uuid REFERENCES plans(id) ON DELETE SET NULL,
  title text NOT NULL,
  unit_price_mnt integer NOT NULL CHECK (unit_price_mnt >= 0),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  total_mnt integer NOT NULL CHECK (total_mnt >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_order_items_order ON order_items(order_id);

CREATE TABLE gift_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('SINGLE_MOVIE','PREMIUM')),
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  duration_days integer NOT NULL CHECK (duration_days > 0),
  amount_mnt integer NOT NULL CHECK (amount_mnt > 0),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PENDING_PAYMENT','ACTIVE','REDEEMED','EXPIRED','CANCELLED')),
  expires_at timestamptz,
  redeemed_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  redeemed_at timestamptz,
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_gift_codes_order ON gift_codes(order_id) WHERE order_id IS NOT NULL;

CREATE TABLE gift_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_code_id uuid NOT NULL UNIQUE REFERENCES gift_codes(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  entitlement_id uuid REFERENCES entitlements(id) ON DELETE SET NULL,
  redeemed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  referred_user_id uuid NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  code text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','QUALIFIED','REWARDED','VOID')),
  qualified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referrals_no_self CHECK (referrer_id <> referred_user_id)
);

CREATE TABLE referral_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_id uuid NOT NULL REFERENCES referrals(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  reward_type text NOT NULL CHECK (reward_type IN ('PREMIUM_DAYS','MOVIE_ENTITLEMENT','NOTE')),
  value integer NOT NULL DEFAULT 0,
  entitlement_id uuid REFERENCES entitlements(id) ON DELETE SET NULL,
  issued_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── Playback & engagement ─────────────────────────
CREATE TABLE playback_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES user_devices(id) ON DELETE CASCADE,
  session_id uuid REFERENCES user_sessions(id) ON DELETE SET NULL,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  episode_id uuid REFERENCES episodes(id) ON DELETE SET NULL,
  entitlement_id uuid REFERENCES entitlements(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ENDED','REVOKED','EXPIRED')),
  lease_expires_at timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  end_reason text,
  ip_hash text,
  user_agent text
);
CREATE UNIQUE INDEX idx_playback_one_active ON playback_sessions(user_id) WHERE status = 'ACTIVE';
CREATE INDEX idx_playback_lease ON playback_sessions(status, lease_expires_at);

CREATE TABLE playback_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playback_session_id uuid REFERENCES playback_sessions(id) ON DELETE SET NULL,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  position_seconds integer,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_playback_events_created ON playback_events(created_at DESC);

CREATE TABLE paid_playback_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  entitlement_id uuid NOT NULL REFERENCES entitlements(id) ON DELETE RESTRICT,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE RESTRICT,
  episode_id uuid REFERENCES episodes(id) ON DELETE SET NULL,
  playback_session_id uuid REFERENCES playback_sessions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_paid_playback_order ON paid_playback_events(order_id);

CREATE TABLE watch_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  episode_id uuid,
  episode_key text NOT NULL DEFAULT '',
  position_seconds integer NOT NULL DEFAULT 0 CHECK (position_seconds >= 0),
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  completion_percent numeric(5,2) NOT NULL DEFAULT 0,
  completed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, movie_id, episode_key)
);

CREATE TABLE watch_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  episode_id uuid,
  episode_key text NOT NULL DEFAULT '',
  first_watched_at timestamptz NOT NULL DEFAULT now(),
  last_watched_at timestamptz NOT NULL DEFAULT now(),
  completed boolean NOT NULL DEFAULT false,
  UNIQUE (user_id, movie_id, episode_key)
);

CREATE TABLE bookmarks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  episode_id uuid,
  position_seconds integer NOT NULL DEFAULT 0,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE favorites (
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, movie_id)
);

CREATE TABLE ratings (
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  score integer NOT NULL CHECK (score BETWEEN 1 AND 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, movie_id)
);

CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  has_spoiler boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE','HIDDEN','DELETED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_comments_movie ON comments(movie_id, created_at DESC);

CREATE TABLE comment_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id uuid NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED','DISMISSED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE playlists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  is_public boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE playlist_items (
  playlist_id uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (playlist_id, movie_id)
);

-- ───────────────────────── Operations ─────────────────────────
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  new_movies boolean NOT NULL DEFAULT true,
  expiring_soon boolean NOT NULL DEFAULT true,
  payment_updates boolean NOT NULL DEFAULT true,
  marketing boolean NOT NULL DEFAULT false
);

CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  subject text NOT NULL,
  category text NOT NULL DEFAULT 'GENERAL',
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','WAITING_FOR_USER','RESOLVED','CLOSED')),
  priority text NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','HIGH')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX idx_tickets_user ON support_tickets(user_id, updated_at DESC);

CREATE TABLE ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('USER','STAFF','SYSTEM')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE content_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  episode_id uuid REFERENCES episodes(id) ON DELETE SET NULL,
  category text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED','DISMISSED')),
  resolved_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE movie_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','PLANNED','ADDED','DECLINED')),
  admin_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  rating integer CHECK (rating BETWEEN 1 AND 5),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE upload_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  filename text NOT NULL,
  mime text NOT NULL,
  size_bytes bigint NOT NULL,
  received_bytes bigint NOT NULL DEFAULT 0,
  checksum text,
  status text NOT NULL DEFAULT 'UPLOADING' CHECK (status IN ('UPLOADING','COMPLETED','CANCELLED','EXPIRED')),
  storage_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE processing_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  episode_id uuid REFERENCES episodes(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'TRANSCODE' CHECK (kind IN ('TRANSCODE','PREPROCESSED_HLS')),
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED','UPLOADING','VALIDATING','PROCESSING','PACKAGING','VERIFYING','READY','FAILED','CANCELLED')),
  progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  source_key text NOT NULL,
  source_filename text,
  source_checksum text,
  result_asset_id uuid REFERENCES video_assets(id) ON DELETE SET NULL,
  error text,
  logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  attempts integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX idx_processing_jobs_state ON processing_jobs(state, created_at);

CREATE TABLE system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE scheduled_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  run_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','DONE','FAILED','CANCELLED')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  result text,
  created_at timestamptz NOT NULL DEFAULT now(),
  executed_at timestamptz
);

CREATE TABLE backup_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name text NOT NULL,
  size_bytes bigint NOT NULL,
  checksum text NOT NULL,
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  note text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE operational_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  level text NOT NULL DEFAULT 'INFO' CHECK (level IN ('DEBUG','INFO','WARN','ERROR','CRITICAL')),
  event text NOT NULL,
  message text,
  correlation_id text,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_operational_events_created ON operational_events(created_at DESC);
