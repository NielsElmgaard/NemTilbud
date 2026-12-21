-- Variants the eTilbudsavis app API lists for an Offer (ADR-0012, #146), as a
-- JSON array of {name, size, unit}. Expand only: null means never read, an
-- empty array means read without variants.
ALTER TABLE offers ADD COLUMN variants_json TEXT;
