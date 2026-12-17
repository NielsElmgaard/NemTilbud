-- Item Type (ADR-0011, #125): a grouping above Product, between Product and
-- Category. Expand only: a nullable Item Type on Products and on Alias Rules.
-- Products keep no Item Type until the backfill assigns them, and the app
-- behaves as before. The rows mirror ITEM_TYPES in
-- src/server/matching/item-types.ts; a test keeps the two in step.
CREATE TABLE IF NOT EXISTS item_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

ALTER TABLE products ADD COLUMN item_type_id TEXT REFERENCES item_types(id);
CREATE INDEX IF NOT EXISTS products_item_type_id_idx ON products(item_type_id);

ALTER TABLE alias_rules ADD COLUMN target_item_type_id TEXT REFERENCES item_types(id);

INSERT OR IGNORE INTO item_types (id, name, sort_order, created_at) VALUES
  ('flaeskesteg', 'Flæskesteg', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hel-kylling', 'Hel kylling', 2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('kyllingebrystfilet', 'Kyllingebrystfilet', 3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grise-og-kalvekoed', 'Hakket grise- og kalvekød', 4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grisekoed', 'Hakket grisekød', 5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-oksekoed', 'Hakket oksekød', 6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-kyllingekoed', 'Hakket kyllingekød', 7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('medister', 'Medister', 8, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gravad-laks', 'Gravad laks', 9, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roeget-laks', 'Røget laks', 10, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('varmroeget-laks', 'Varmrøget laks', 11, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('laksefilet', 'Laksefilet', 12, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('skrabeaeg', 'Skrabeæg', 13, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appelsiner', 'Appelsiner', 14, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('clementiner', 'Clementiner', 15, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('aebler', 'Æbler', 16, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('kartofler', 'Kartofler', 17, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('loeg', 'Løg', 18, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roedloeg', 'Rødløg', 19, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('guleroedder', 'Gulerødder', 20, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roedkaal', 'Rødkål', 21, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
