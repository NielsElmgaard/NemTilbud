---
name: nemtilbud-ui
description: NemTilbud UI/UX rules for simple, low-density, mobile-first web design. Use when designing, simplifying, or making responsive any view, card, filter, modal, or CSS in NemTilbud.
---

Project UI/UX rules for NemTilbud: **calm, scannable, mobile-first** web design in plain CSS. Pairs with the `impeccable` skill (`distill`, `adapt`, `polish`) — when both apply, NemTilbud's density caps and stack constraints take precedence.

## Information budget (progressive disclosure)

Users scan weekly grocery offers quickly on a phone. Keep the default surface quiet and push secondary details behind an explicit tap.

- **Offer card default view (max 5 data points):** product name, total price (+ unit price when present), chain, one key signal (price verdict or multibuy/warning when critical), and one primary action (`Tilføj til indkøbsliste`).
- **Move behind tap / drawer / overflow menu:** raw circular title, long description, alternative offers, price history, and administrative correction controls (`Sammensmelt`, `Ret match`).
- **One primary action per view or card.** De-emphasize secondary actions visually (ghost/text button or overflow menu).
- **Compact chrome above the fold on mobile:** keep header, navigation, and filters compact enough that the first offer or list item is visible near the top of a 375×812 px viewport. Collapse rarely used filters and sync/admin actions into a `Filtre` drawer or menu on small screens.

## Mobile-first & responsive rules

- **Viewport targets:** design for **375 px** (mobile) first, then **768 px** (tablet), then **1200 px** (desktop).
- **Zero accidental horizontal page scroll:** wrap or stack grids cleanly; restrict horizontal scrolling to intentional chip strips with clear scroll affordance.
- **Touch ergonomics:** make interactive targets (buttons, tabs, chips, inputs) at least **44×44 px** on touch viewports with comfortable spacing between adjacent controls.
- **Input font size:** keep `<input>` and `<select>` text at **16 px (`1rem`) or larger** on mobile so iOS Safari stays unzoomed on focus.
- **Modals & drawers on mobile:** render full-width bottom sheets or full-screen sheets with sticky header/close action rather than cramped centered boxes.

## Visual simplicity & CSS stack

- **Plain CSS only:** style through CSS custom properties in `src/client/styles.css` (`--bg`, `--surface`, `--text`, `--text-muted`, `--border`, `--primary`, semantic tokens). Keep the stack dependency-free — introduce no CSS framework or UI component library unless explicitly requested.
- **Calm hierarchy:** use whitespace, type scale, and weight instead of nested borders, heavy shadows, or stacked badges (max 2 badges visible at once per card).
- **Danish microcopy:** keep labels short, direct, and consistent with existing Danish copy.

## Workflow

1. **Audit & budget:** list the 3–5 primary elements that stay visible by default and name every secondary element moving behind a tap or drawer.
2. **Simplify & adapt:** apply `impeccable` (`distill` to cut clutter, `adapt` for responsive layouts) while enforcing the rules above in `src/client/components/` and `src/client/styles.css`.
3. **Verify before finishing:**
   - Run `npm run typecheck` and `npm test` until green; update or add component tests for changed interactions.
   - Inspect rendered layouts at mobile (~375 px) and desktop (~1280 px) widths and confirm: zero horizontal page overflow, touch targets ≥ 44 px on mobile, max 5 primary data points per default offer card, and first content item reachable without scrolling past stacked filter walls.
