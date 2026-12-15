-- NemTilbud D1 initial schema and reference seed data

CREATE TABLE IF NOT EXISTS chains (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  external_id TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  logo_url TEXT,
  is_active_by_default INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_key TEXT NOT NULL UNIQUE,
  brand TEXT,
  category_id TEXT NOT NULL REFERENCES categories(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS circulars (
  id TEXT PRIMARY KEY,
  chain_id TEXT NOT NULL REFERENCES chains(id),
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  label TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  published_at TEXT,
  is_non_food INTEGER NOT NULL DEFAULT 0,
  offer_count INTEGER NOT NULL DEFAULT 0,
  raw_snapshot TEXT NOT NULL,
  first_synced_at TEXT NOT NULL,
  last_synced_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS circulars_source_external_id_idx
  ON circulars(source, external_id);

CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  chain_id TEXT NOT NULL REFERENCES chains(id),
  circular_id TEXT NOT NULL REFERENCES circulars(id),
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  total_price REAL NOT NULL,
  pre_price REAL,
  currency TEXT NOT NULL DEFAULT 'DKK',
  image_url TEXT,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  published_at TEXT,
  circular_page INTEGER,
  is_non_food INTEGER NOT NULL DEFAULT 0,
  product_id TEXT REFERENCES products(id),
  category_id TEXT REFERENCES categories(id),
  brand TEXT,
  unit_price_min REAL,
  unit_price_max REAL,
  standard_unit TEXT,
  min_buy_quantity INTEGER NOT NULL DEFAULT 1,
  pack_size_display TEXT,
  raw_quantity_json TEXT,
  raw_snapshot TEXT NOT NULL,
  first_synced_at TEXT NOT NULL,
  last_synced_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS offers_chain_circular_external_id_idx
  ON offers(chain_id, circular_id, external_id);

CREATE INDEX IF NOT EXISTS offers_validity_idx
  ON offers(valid_from, valid_to);

CREATE INDEX IF NOT EXISTS offers_product_id_idx
  ON offers(product_id);

CREATE INDEX IF NOT EXISTS offers_product_valid_to_idx
  ON offers(product_id, valid_to);

CREATE INDEX IF NOT EXISTS offers_category_id_idx
  ON offers(category_id);

CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_chain_ids_json TEXT NOT NULL,
  include_non_food INTEGER NOT NULL DEFAULT 0,
  trip_plan_priority_mode TEXT NOT NULL DEFAULT 'max_coverage_then_lowest_total',
  trip_plan_max_chains INTEGER NOT NULL DEFAULT 2,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  trigger TEXT NOT NULL,
  total_circulars_ingested INTEGER NOT NULL DEFAULT 0,
  total_offers_ingested INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS sync_chain_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_run_id INTEGER NOT NULL REFERENCES sync_runs(id),
  chain_id TEXT NOT NULL REFERENCES chains(id),
  status TEXT NOT NULL,
  circulars_count INTEGER NOT NULL DEFAULT 0,
  offers_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alias_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_type TEXT NOT NULL,
  match_scope TEXT NOT NULL,
  match_key TEXT NOT NULL,
  extra_match_keys_json TEXT NOT NULL DEFAULT '[]',
  source_label TEXT NOT NULL,
  source_product_id TEXT,
  target_product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
  target_category_id TEXT REFERENCES categories(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS alias_rules_scope_key_idx
  ON alias_rules(match_scope, match_key);

CREATE TABLE IF NOT EXISTS shopping_list_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  checked INTEGER NOT NULL DEFAULT 0,
  selected_offer_id TEXT REFERENCES offers(id),
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  category_id TEXT REFERENCES categories(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS shopping_list_entries_checked_idx
  ON shopping_list_entries(checked);

CREATE INDEX IF NOT EXISTS shopping_list_entries_offer_idx
  ON shopping_list_entries(selected_offer_id);

CREATE INDEX IF NOT EXISTS shopping_list_entries_product_idx
  ON shopping_list_entries(product_id);

CREATE TABLE IF NOT EXISTS watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  target_category_id TEXT REFERENCES categories(id),
  target_query TEXT,
  condition_type TEXT NOT NULL,
  threshold_value REAL,
  threshold_unit TEXT,
  chain_ids_json TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS watches_active_idx
  ON watches(is_active);

CREATE TABLE IF NOT EXISTS watch_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id INTEGER NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
  offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  is_seen INTEGER NOT NULL DEFAULT 0,
  seen_at TEXT,
  matched_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_matches_watch_offer_idx
  ON watch_matches(watch_id, offer_id);

CREATE INDEX IF NOT EXISTS watch_matches_seen_idx
  ON watch_matches(is_seen);

CREATE INDEX IF NOT EXISTS watch_matches_matched_at_idx
  ON watch_matches(matched_at);

INSERT OR IGNORE INTO chains (id, name, external_id, color, logo_url, is_active_by_default, sort_order, created_at) VALUES
  ('rema-1000', 'REMA 1000', 'rema-1000', '#014693', NULL, 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('netto', 'Netto', 'netto', '#E5B800', NULL, 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('lidl', 'Lidl', 'lidl', '#0347A1', NULL, 1, 3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('meny', 'MENY', 'meny', '#CD0931', NULL, 1, 4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('365discount', '365discount', '365discount', '#01AA46', NULL, 1, 5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

INSERT OR IGNORE INTO categories (id, name, sort_order, created_at) VALUES
  ('frugt-og-groent', 'Frugt & grønt', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('broed-og-bagvaerk', 'Brød & bagværk', 2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('koed-og-fjerkrae', 'Kød & fjerkræ', 3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('fisk-og-skaldyr', 'Fisk & skaldyr', 4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('paalaeg-og-koel', 'Pålæg & køl', 5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('maelk-og-mejeri', 'Mælk & mejeri', 6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('smoer-og-blandingsprodukter', 'Smør & blandingsprodukter', 7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ost', 'Ost', 8, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('skrabeaeg-og-aeg', 'Skrabeæg & æg', 9, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('frost', 'Frost', 10, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('kaffe-og-te', 'Kaffe & te', 11, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('morgenmad', 'Morgenmad', 12, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('pasta-ris-og-korn', 'Pasta, ris & korn', 13, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('kolonial-og-konserves', 'Kolonial & konserves', 14, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('drikkevarer', 'Drikkevarer', 15, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('oel-vin-og-spiritus', 'Øl, vin & spiritus', 16, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('slik-og-snacks', 'Slik & snacks', 17, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('husholdning', 'Husholdning', 18, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('personlig-pleje', 'Personlig pleje', 19, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('baby-og-smaaboern', 'Baby & småbørn', 20, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('nonfood-og-diverse', 'Nonfood & diverse', 21, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

INSERT OR IGNORE INTO app_settings (
  id,
  default_chain_ids_json,
  include_non_food,
  trip_plan_priority_mode,
  trip_plan_max_chains,
  updated_at
) VALUES (
  1,
  '["rema-1000","netto","lidl","meny","365discount"]',
  0,
  'max_coverage_then_lowest_total',
  2,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);
