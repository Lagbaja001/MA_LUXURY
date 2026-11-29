CREATE TABLE partner_businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  created TEXT NOT NULL
);
CREATE TABLE partner_listings (
  id TEXT PRIMARY KEY,
  business TEXT NOT NULL REFERENCES partner_businesses(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('studio','two-bedroom','three-bedroom')),
  location TEXT NOT NULL,
  description TEXT NOT NULL,
  photo TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)),
  created TEXT NOT NULL
);
CREATE INDEX partner_listings_business ON partner_listings(business);
CREATE INDEX partner_listings_published ON partner_listings(published, name);
