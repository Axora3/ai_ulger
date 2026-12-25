-- 0002: order_items хүснэгтийг нэмнэ (0001-ийн дараа үүссэн орчинд ч аюулгүйгээр хэрэгжинэ).
CREATE TABLE IF NOT EXISTS order_items (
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
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
