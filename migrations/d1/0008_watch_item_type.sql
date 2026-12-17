-- Watch on an Item Type (ADR-0011, #127). Expand only: a nullable Item Type
-- target on Watches, beside Product, Category and the query targets.
ALTER TABLE watches ADD COLUMN target_item_type_id TEXT REFERENCES item_types(id);
