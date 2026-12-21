-- The Unit Price and pack size of one Product in an Alternative Offer
-- (ADR-0012, #147), in the Offer's standard unit. Expand only: all three are
-- null when the link has none of its own, and the Offer's apply.
ALTER TABLE offer_products ADD COLUMN unit_price_min REAL;
ALTER TABLE offer_products ADD COLUMN unit_price_max REAL;
ALTER TABLE offer_products ADD COLUMN pack_size_display TEXT;
