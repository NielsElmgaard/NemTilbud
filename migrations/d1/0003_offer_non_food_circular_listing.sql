-- Whether any merged copy of an Offer was listed in a Non-food Circular (#75, ADR-0008).
ALTER TABLE offers ADD COLUMN listed_in_non_food_circular INTEGER NOT NULL DEFAULT 0;
