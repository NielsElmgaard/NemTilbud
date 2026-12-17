-- First half of the contract step of ADR-0010 (#109). offer_products is the
-- only Offer->Product link and nothing reads or writes offers.product_id any
-- more. Its foreign key has no ON DELETE action, so a stale value would stop a
-- merged or orphaned Product from being deleted: clear it. A later migration
-- drops the column once Workers that name it are gone.
UPDATE offers SET product_id = NULL WHERE product_id IS NOT NULL;
