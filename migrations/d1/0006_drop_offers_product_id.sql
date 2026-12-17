-- Second half of the contract step of ADR-0010 (#109). Migration 0005 cleared
-- offers.product_id and the Worker deployed with it no longer names the
-- column. This cannot be undone. SQLite refuses to drop an indexed column,
-- so the indexes on it go first.
DROP INDEX IF EXISTS offers_product_valid_to_idx;
DROP INDEX IF EXISTS offers_product_id_idx;
ALTER TABLE offers DROP COLUMN product_id;
