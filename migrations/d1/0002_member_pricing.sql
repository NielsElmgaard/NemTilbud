-- Member Requirement metadata and non-member fallback price (ADR-0009).
ALTER TABLE offers ADD COLUMN non_member_price REAL;
ALTER TABLE offers ADD COLUMN member_requirement_label TEXT;
ALTER TABLE offers ADD COLUMN member_min_basket_spend REAL;
ALTER TABLE offers ADD COLUMN member_price_unparsed INTEGER NOT NULL DEFAULT 0;
