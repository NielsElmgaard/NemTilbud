-- Expand step of linking an Offer to a set of Products (ADR-0010, #102).
-- The link table sits beside offers.product_id; writers keep both in step.
CREATE TABLE IF NOT EXISTS offer_products (
  offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (offer_id, product_id)
);

CREATE INDEX IF NOT EXISTS offer_products_product_id_idx
  ON offer_products(product_id);

INSERT OR IGNORE INTO offer_products (offer_id, product_id)
  SELECT id, product_id FROM offers WHERE product_id IS NOT NULL;
