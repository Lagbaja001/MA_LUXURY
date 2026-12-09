ALTER TABLE bachs_checkouts ADD COLUMN merchant TEXT NOT NULL DEFAULT 'shared'
  CHECK (merchant IN ('shared', 'ma-luxury'));
