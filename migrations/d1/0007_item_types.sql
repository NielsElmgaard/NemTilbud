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
  ('hakket-grise-og-kalvekoed-4-7', 'Hakket grise- og kalvekød 4-7 %', 4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grise-og-kalvekoed-8-12', 'Hakket grise- og kalvekød 8-12 %', 5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grise-og-kalvekoed-14-18', 'Hakket grise- og kalvekød 14-18 %', 6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grisekoed-4-7', 'Hakket grisekød 4-7 %', 7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grisekoed-8-12', 'Hakket grisekød 8-12 %', 8, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grisekoed-14-18', 'Hakket grisekød 14-18 %', 9, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-oksekoed-4-7', 'Hakket oksekød 4-7 %', 10, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-oksekoed-8-12', 'Hakket oksekød 8-12 %', 11, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-oksekoed-14-18', 'Hakket oksekød 14-18 %', 12, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-kyllingekoed', 'Hakket kyllingekød', 13, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('medister', 'Medister', 14, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gravad-laks', 'Gravad laks', 15, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roeget-laks', 'Røget laks', 16, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('varmroeget-laks', 'Varmrøget laks', 17, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('laksefilet', 'Laksefilet', 18, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('skrabeaeg', 'Skrabeæg', 19, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appelsiner', 'Appelsiner', 20, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('clementiner', 'Clementiner', 21, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('aebler', 'Æbler', 22, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('kartofler', 'Kartofler', 23, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('loeg', 'Løg', 24, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roedloeg', 'Rødløg', 25, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('guleroedder', 'Gulerødder', 26, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roedkaal', 'Rødkål', 27, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
