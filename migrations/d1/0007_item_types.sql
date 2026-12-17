-- Item Type (ADR-0011, #125): a grouping above Product, between Product and
-- Category; each Item Type belongs to one Category. Expand only: a nullable
-- Item Type on Products and on Alias Rules. Products keep no Item Type until
-- the backfill assigns them, and the app behaves as before. The rows mirror ITEM_TYPES in
-- src/server/matching/item-types.ts; a test keeps the two in step.
CREATE TABLE IF NOT EXISTS item_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

ALTER TABLE products ADD COLUMN item_type_id TEXT REFERENCES item_types(id);
CREATE INDEX IF NOT EXISTS products_item_type_id_idx ON products(item_type_id);

ALTER TABLE alias_rules ADD COLUMN target_item_type_id TEXT REFERENCES item_types(id);

INSERT OR IGNORE INTO item_types (id, name, category_id, sort_order, created_at) VALUES
  ('flaeskesteg', 'Flæskesteg', 'koed-og-fjerkrae', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hel-kylling', 'Hel kylling', 'koed-og-fjerkrae', 2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('kyllingebrystfilet', 'Kyllingebrystfilet', 'koed-og-fjerkrae', 3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grise-og-kalvekoed-4-7', 'Hakket grise- og kalvekød 4-7 %', 'koed-og-fjerkrae', 4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grise-og-kalvekoed-8-12', 'Hakket grise- og kalvekød 8-12 %', 'koed-og-fjerkrae', 5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grise-og-kalvekoed-14-18', 'Hakket grise- og kalvekød 14-18 %', 'koed-og-fjerkrae', 6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grisekoed-4-7', 'Hakket grisekød 4-7 %', 'koed-og-fjerkrae', 7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grisekoed-8-12', 'Hakket grisekød 8-12 %', 'koed-og-fjerkrae', 8, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-grisekoed-14-18', 'Hakket grisekød 14-18 %', 'koed-og-fjerkrae', 9, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-oksekoed-4-7', 'Hakket oksekød 4-7 %', 'koed-og-fjerkrae', 10, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-oksekoed-8-12', 'Hakket oksekød 8-12 %', 'koed-og-fjerkrae', 11, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-oksekoed-14-18', 'Hakket oksekød 14-18 %', 'koed-og-fjerkrae', 12, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('hakket-kyllingekoed', 'Hakket kyllingekød', 'koed-og-fjerkrae', 13, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('medister', 'Medister', 'koed-og-fjerkrae', 14, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gravad-laks', 'Gravad laks', 'fisk-og-skaldyr', 15, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roeget-laks', 'Røget laks', 'fisk-og-skaldyr', 16, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('varmroeget-laks', 'Varmrøget laks', 'fisk-og-skaldyr', 17, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('laksefilet', 'Laksefilet', 'fisk-og-skaldyr', 18, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('skrabeaeg', 'Skrabeæg', 'skrabeaeg-og-aeg', 19, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appelsiner', 'Appelsiner', 'frugt-og-groent', 20, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('clementiner', 'Clementiner', 'frugt-og-groent', 21, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('aebler', 'Æbler', 'frugt-og-groent', 22, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('kartofler', 'Kartofler', 'frugt-og-groent', 23, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('loeg', 'Løg', 'frugt-og-groent', 24, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roedloeg', 'Rødløg', 'frugt-og-groent', 25, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('guleroedder', 'Gulerødder', 'frugt-og-groent', 26, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roedkaal', 'Rødkål', 'frugt-og-groent', 27, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('roedkaal-paa-glas', 'Rødkål på glas', 'kolonial-og-konserves', 28, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
