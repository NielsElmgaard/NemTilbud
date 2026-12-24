// THROWAWAY PROTOTYPE — Three variants of Variant strip placement inside ProductDetailSheet,
// switchable via ?variant=A|B|C, mounted on the real Offers page.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  CategoryDto,
  ChainDto,
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
} from "../../shared/types.js";
import { App } from "../App.js";
import {
  PrototypeSwitcher,
  type PrototypeVariantOption,
} from "./PrototypeSwitcher.js";

export type DetailVariantsPlacementKey = "A" | "B" | "C";

export const DETAIL_VARIANTS_PROTOTYPE_OPTIONS: readonly PrototypeVariantOption<DetailVariantsPlacementKey>[] =
  [
    { key: "A", label: "Under tilbuds-boks" },
    { key: "B", label: "Galleri i toppen" },
    { key: "C", label: "Under Gælder for & advarsel" },
  ];

export interface PrototypeVariantItem {
  name: string;
  size: number | null;
  unit: "gram" | "kilogram" | "milliliter" | "centiliter" | "liter" | "piece" | null;
  imageUrl: string | null;
}

export interface VariantsPrototypeContextValue {
  variant: DetailVariantsPlacementKey;
  initialOpenProductId: string;
  variantsByOfferId: ReadonlyMap<string, readonly PrototypeVariantItem[]>;
}

const VariantsPrototypeContext =
  createContext<VariantsPrototypeContextValue | null>(null);

export function useVariantsPrototype(): VariantsPrototypeContextValue | null {
  return useContext(VariantsPrototypeContext);
}

export function readPrototypeVariantParam(): DetailVariantsPlacementKey | null {
  const isDev =
    (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;
  if (!isDev || typeof window === "undefined") {
    return null;
  }
  const raw = new URLSearchParams(window.location.search)
    .get("variant")
    ?.toUpperCase();
  if (raw === "A" || raw === "B" || raw === "C") {
    return raw;
  }
  return null;
}

function writePrototypeVariantParam(next: DetailVariantsPlacementKey): void {
  const params = new URLSearchParams(window.location.search);
  params.set("variant", next);
  const nextUrl = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

/** Gentle normalization of pure ALL CAPS catalogue names (Q6). */
function formatVariantName(raw: string): string {
  const trimmed = raw.trim();
  const hasLetters = /[A-Za-zÆØÅæøå]/.test(trimmed);
  if (!hasLetters || trimmed !== trimmed.toUpperCase()) {
    return trimmed;
  }
  const lower = trimmed.toLocaleLowerCase("da-DK");
  return lower.charAt(0).toLocaleUpperCase("da-DK") + lower.slice(1);
}

function formatVariantSize(
  size: number | null,
  unit: PrototypeVariantItem["unit"],
): string | null {
  if (size === null || unit === null) {
    return null;
  }
  const formatted = new Intl.NumberFormat("da-DK", {
    maximumFractionDigits: 2,
  }).format(size);
  switch (unit) {
    case "gram":
      return `${formatted} g`;
    case "kilogram":
      return `${formatted} kg`;
    case "milliliter":
      return `${formatted} ml`;
    case "centiliter":
      return `${formatted} cl`;
    case "liter":
      return `${formatted} l`;
    case "piece":
      return `${formatted} stk.`;
  }
}

/** Dedupe exact duplicates (name + size + image), sort images first (Q6, Q11). */
function prepareDisplayVariants(
  variants: readonly PrototypeVariantItem[],
): PrototypeVariantItem[] {
  const seen = new Set<string>();
  const unique: PrototypeVariantItem[] = [];
  for (const v of variants) {
    const key = `${v.name.trim().toLowerCase()}|${v.size ?? ""}|${v.unit ?? ""}|${v.imageUrl ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(v);
    }
  }
  const withImage = unique.filter((v) => Boolean(v.imageUrl));
  const withoutImage = unique.filter((v) => !v.imageUrl);
  return [...withImage, ...withoutImage];
}

function svgPackImage(
  bg: string,
  accent: string,
  title: string,
  subtitle: string,
  shape: "tub" | "box" | "pizza",
): string {
  const safeTitle = title.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const safeSub = subtitle.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const graphic =
    shape === "pizza"
      ? `<circle cx="90" cy="78" r="46" fill="${accent}" stroke="#d97706" stroke-width="6"/>
         <circle cx="75" cy="68" r="7" fill="#b91c1c"/>
         <circle cx="104" cy="70" r="7" fill="#b91c1c"/>
         <circle cx="90" cy="94" r="7" fill="#b91c1c"/>
         <circle cx="76" cy="90" r="5" fill="#15803d"/>
         <circle cx="103" cy="92" r="5" fill="#15803d"/>`
      : shape === "box"
        ? `<rect x="34" y="28" width="112" height="92" rx="10" fill="${accent}" stroke="rgba(15,23,42,0.12)" stroke-width="2"/>
           <rect x="44" y="38" width="92" height="28" rx="6" fill="rgba(255,255,255,0.22)"/>`
        : `<path d="M40 52 h100 l-10 66 a10 10 0 0 1 -10 8 h-60 a10 10 0 0 1 -10 -8 z" fill="${accent}"/>
           <rect x="34" y="42" width="112" height="14" rx="6" fill="${accent}" stroke="rgba(15,23,42,0.16)" stroke-width="2"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 150">
    <rect width="180" height="150" rx="12" fill="${bg}"/>
    ${graphic}
    <text x="90" y="92" text-anchor="middle" font-family="system-ui,sans-serif" font-size="13" font-weight="700" fill="#ffffff">${safeTitle}</text>
    <text x="90" y="138" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" font-weight="600" fill="#475569">${safeSub}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const BOLOGNA_OFFER_ID = "rema-1000:tjek:6haN9PCz:JmCLNWFllq3k6b3L2Q7nX";
const BOLOGNA_ALT_NETTO_ID = "netto:tjek:demo:bologna-alt";
const MAGNUM_OFFER_ID = "meny:tjek:Fj87vKZq:iDYUq-LAO5C_siFxyhuWx";
const MODENA_OFFER_ID = "rema-1000:tjek:6haN9PCz:Uo__cfQZX9pYDt7i04r4S";
const KALV_OFFER_ID = "rema-1000:tjek:6haN9PCz:A6VAFMZtdBMqSo72vwLje";

const PROTOTYPE_VARIANTS_BY_OFFER_ID = new Map<
  string,
  readonly PrototypeVariantItem[]
>([
  [
    MAGNUM_OFFER_ID,
    [
      {
        name: "Magnum Almond",
        size: 6,
        unit: "piece",
        imageUrl: svgPackImage("#fef3c7", "#92400e", "ALMOND", "6 stk.", "box"),
      },
      {
        name: "Magnum Classic",
        size: 6,
        unit: "piece",
        imageUrl: svgPackImage("#f5f5f4", "#57534e", "CLASSIC", "6 stk.", "box"),
      },
      {
        name: "Magnum White Chocolate",
        size: null,
        unit: null,
        imageUrl: svgPackImage("#f8fafc", "#64748b", "WHITE", "Magnum", "box"),
      },
      {
        name: "Toms Skildpadde Islagkage",
        size: 1300,
        unit: "milliliter",
        imageUrl: svgPackImage("#dcfce7", "#166534", "SKILDPADDE", "1.300 ml", "box"),
      },
    ],
  ],
  [
    BOLOGNA_OFFER_ID,
    [
      // Intentionally first in API order, without image — sorted last per Q11!
      {
        name: "Bologna is - Limone - Spot",
        size: null,
        unit: null,
        imageUrl: null,
      },
      {
        name: "CARAMELLO IS",
        size: 750,
        unit: "milliliter",
        imageUrl: svgPackImage("#fffbeb", "#b45309", "CARAMELLO", "750 ml", "tub"),
      },
      {
        name: "CIOCCOLATO IS",
        size: 750,
        unit: "milliliter",
        imageUrl: svgPackImage("#f5f5f4", "#44403c", "CIOCCOLATO", "750 ml", "tub"),
      },
      {
        name: "CIOCK MENTA IS",
        size: 750,
        unit: "milliliter",
        imageUrl: svgPackImage("#ecfdf5", "#047857", "CIOCK MENTA", "750 ml", "tub"),
      },
      {
        name: "PANNA CON FRAGOLE IS",
        size: 750,
        unit: "milliliter",
        imageUrl: svgPackImage("#fff1f2", "#be123c", "FRAGOLE", "750 ml", "tub"),
      },
      {
        name: "PISTACCHIO IS",
        size: 750,
        unit: "milliliter",
        imageUrl: svgPackImage("#f0fdf4", "#15803d", "PISTACCHIO", "750 ml", "tub"),
      },
      {
        name: "STRACCIATELLA IS",
        size: 750,
        unit: "milliliter",
        imageUrl: svgPackImage("#f8fafc", "#334155", "STRACCIATELLA", "750 ml", "tub"),
      },
      {
        name: "VANIGLIA IS",
        size: 750,
        unit: "milliliter",
        imageUrl: svgPackImage("#fefce8", "#a16207", "VANIGLIA", "750 ml", "tub"),
      },
    ],
  ],
  [
    MODENA_OFFER_ID,
    [
      {
        name: "BOLOGNESE",
        size: 440,
        unit: "gram",
        imageUrl: svgPackImage("#fef2f2", "#dc2626", "BOLOGNESE", "440 g", "pizza"),
      },
      {
        name: "DIAVOLA",
        size: 430,
        unit: "gram",
        imageUrl: svgPackImage("#fff7ed", "#ea580c", "DIAVOLA", "430 g", "pizza"),
      },
      {
        name: "MARGHERITA",
        size: 420,
        unit: "gram",
        imageUrl: svgPackImage("#fefce8", "#ca8a04", "MARGHERITA", "420 g", "pizza"),
      },
      {
        name: "PANCETTA E FUNGHI",
        size: 420,
        unit: "gram",
        imageUrl: svgPackImage("#f5f5f4", "#78716c", "PANCETTA", "420 g", "pizza"),
      },
      {
        name: "PATATE MASCARPONE",
        size: 410,
        unit: "gram",
        imageUrl: svgPackImage("#fafaf9", "#a8a29e", "PATATE", "410 g", "pizza"),
      },
      {
        name: "PEPPERONI",
        size: 400,
        unit: "gram",
        imageUrl: svgPackImage("#fef2f2", "#b91c1c", "PEPPERONI", "400 g", "pizza"),
      },
      {
        name: "PROSCIUTTO E SPINACI",
        size: 425,
        unit: "gram",
        imageUrl: svgPackImage("#f0fdf4", "#16a34a", "SPINACI", "425 g", "pizza"),
      },
      {
        name: "PROSCIUTTO RUCOLA",
        size: 395,
        unit: "gram",
        imageUrl: svgPackImage("#ecfdf5", "#059669", "RUCOLA", "395 g", "pizza"),
      },
    ],
  ],
  [
    KALV_OFFER_ID,
    [
      { name: "Kalvemørbrad", size: null, unit: null, imageUrl: null },
      { name: "Kalvemørbrad dybfrost", size: null, unit: null, imageUrl: null },
    ],
  ],
]);

/** Horizontal single-row variant strip with isolated horizontal scroll (Q4, Q5, Q6, Q9, Q10, Q11). */
export function PrototypeVariantsStrip({
  variants,
  compactHeading = false,
}: {
  variants: readonly PrototypeVariantItem[];
  compactHeading?: boolean;
}) {
  const prepared = useMemo(() => prepareDisplayVariants(variants), [variants]);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [failedImages, setFailedImages] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    return () => observer.disconnect();
  }, [prepared.length, updateScrollState]);

  // Q2: only show when >= 2 variants
  if (prepared.length < 2) {
    return null;
  }

  const anyHasImage = prepared.some(
    (v, index) => Boolean(v.imageUrl) && !failedImages.has(index),
  );

  const scrollByCards = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const amount = Math.max(220, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * amount, behavior: "smooth" });
  };

  return (
    <section
      className={`detail-sheet-variants${compactHeading ? " is-gallery-top" : ""}`}
      aria-label={`Varianter (${prepared.length})`}
    >
      <div className="detail-variants-header">
        <h3 className="detail-sheet-section-title detail-variants-title">
          Varianter ({prepared.length})
        </h3>
        {anyHasImage && (canScrollLeft || canScrollRight) ? (
          <div className="detail-variants-desktop-arrows">
            <button
              type="button"
              className="detail-variants-arrow-btn"
              aria-label="Scroll varianter til venstre"
              disabled={!canScrollLeft}
              onClick={() => scrollByCards(-1)}
            >
              ‹
            </button>
            <button
              type="button"
              className="detail-variants-arrow-btn"
              aria-label="Scroll varianter til højre"
              disabled={!canScrollRight}
              onClick={() => scrollByCards(1)}
            >
              ›
            </button>
          </div>
        ) : null}
      </div>

      {anyHasImage ? (
        <div
          ref={scrollerRef}
          className="detail-variants-strip"
          onScroll={updateScrollState}
        >
          {prepared.map((variant, index) => {
            const showImage = Boolean(variant.imageUrl) && !failedImages.has(index);
            const sizeText = formatVariantSize(variant.size, variant.unit);
            return (
              <article
                key={`${variant.name}-${index}`}
                className="detail-variant-card"
              >
                <div className="detail-variant-thumb">
                  {showImage ? (
                    <img
                      src={variant.imageUrl!}
                      alt={formatVariantName(variant.name)}
                      loading="lazy"
                      onError={() =>
                        setFailedImages((prev) => new Set([...prev, index]))
                      }
                    />
                  ) : (
                    <div
                      className="detail-variant-placeholder"
                      aria-hidden="true"
                    >
                      <svg
                        width="24"
                        height="24"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="3" y="3" width="18" height="18" rx="3" />
                        <circle cx="9" cy="9" r="1.5" />
                        <path d="m21 15-4.5-4.5a1.5 1.5 0 0 0-2.1 0L6 19" />
                      </svg>
                    </div>
                  )}
                </div>
                <div className="detail-variant-body">
                  <p className="detail-variant-name">
                    {formatVariantName(variant.name)}
                  </p>
                  {sizeText ? (
                    <span className="detail-variant-size">{sizeText}</span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <ul className="detail-variants-text-list">
          {prepared.map((variant, index) => {
            const sizeText = formatVariantSize(variant.size, variant.unit);
            return (
              <li
                key={`${variant.name}-${index}`}
                className="detail-variants-text-chip"
              >
                <span>{formatVariantName(variant.name)}</span>
                {sizeText ? (
                  <span className="detail-variant-size">{sizeText}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export interface DetailSheetSlots {
  heroImage: ReactNode;
  copy: ReactNode;
  bestOffer: ReactNode;
  variants: ReactNode;
  offerProducts: ReactNode;
  nextWeekWarning: ReactNode;
  allOffers: ReactNode;
  itemTypeComparison: ReactNode;
  sharedAlternativeOffers: ReactNode;
}

/** Variant A: Directly below the main offer box (above Gælder for & Next-Week Warning). */
export function VariantA(slots: DetailSheetSlots) {
  return (
    <>
      {slots.heroImage}
      {slots.copy}
      {slots.bestOffer}
      {slots.variants}
      {slots.offerProducts}
      {slots.nextWeekWarning}
      {slots.allOffers}
      {slots.itemTypeComparison}
      {slots.sharedAlternativeOffers}
    </>
  );
}

/** Variant B: Visual gallery first — directly below hero image, before title, price & action. */
export function VariantB(slots: DetailSheetSlots) {
  return (
    <>
      {slots.heroImage}
      {slots.variants}
      {slots.copy}
      {slots.bestOffer}
      {slots.offerProducts}
      {slots.nextWeekWarning}
      {slots.allOffers}
      {slots.itemTypeComparison}
      {slots.sharedAlternativeOffers}
    </>
  );
}

/** Variant C: Decision signals first — Variants placed below Gælder for & Next-Week Warning. */
export function VariantC(slots: DetailSheetSlots) {
  return (
    <>
      {slots.heroImage}
      {slots.copy}
      {slots.bestOffer}
      {slots.offerProducts}
      {slots.nextWeekWarning}
      {slots.variants}
      {slots.allOffers}
      {slots.itemTypeComparison}
      {slots.sharedAlternativeOffers}
    </>
  );
}

function buildPrototypeData(): {
  chains: ChainDto[];
  categories: CategoryDto[];
  offersResponse: OffersResponse;
} {
  const chains: ChainDto[] = [
    {
      id: "rema-1000",
      name: "REMA 1000",
      externalId: "11deC",
      color: "#0055A5",
      logoUrl: null,
      isActiveByDefault: true,
    },
    {
      id: "meny",
      name: "MENY",
      externalId: "267e1m",
      color: "#8B1538",
      logoUrl: null,
      isActiveByDefault: true,
    },
    {
      id: "netto",
      name: "Netto",
      externalId: "9ba51",
      color: "#FFD200",
      logoUrl: null,
      isActiveByDefault: true,
    },
  ];

  const categories: CategoryDto[] = [
    { id: "frost", name: "Frost & is", sortOrder: 1 },
    { id: "koed", name: "Kød & fjerkræ", sortOrder: 2 },
  ];

  const magnumOffer: OfferDto = {
    id: MAGNUM_OFFER_ID,
    chainId: "meny",
    chainName: "MENY",
    chainColor: "#8B1538",
    circularId: "meny:Fj87vKZq",
    circularLabel: "Uge 52",
    externalId: "iDYUq-LAO5C_siFxyhuWx",
    title:
      "MAGNUM ISPINDE, TOMS SKILDPADDE ELLER PREMIER IS KÆMPE SOLBÆR ISLAGKAGE",
    description:
      "Flere varianter. 1,1-1,3 liter / 6 stk. Max. literpris 40,91. Frost.",
    totalPrice: 45,
    prePrice: null,
    currency: "DKK",
    imageUrl:
      "https://image-transformer-api.tjek.com/?u=s3%3A%2F%2Fsgn-prd-assets%2Fuploads%2FFj87vKZq%2Fp-18.webp&w=600&x1r=0.029&x2r=0.52&y1r=0.495&y2r=0.734&s=06b952f2c1ef01e2c1bc8b8607537623",
    validFrom: "2026-12-21T00:00:00.000Z",
    validTo: "2026-12-31T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [
      {
        id: "prod:magnum-ispinde",
        name: "Magnum Ispinde",
        brand: "Magnum",
        unitPriceMin: 7.5,
        unitPriceMax: 7.5,
        packSizeDisplay: "6 stk.",
        priceVerdict: {
          status: "good",
          standardUnit: "l",
          currentUnitPrice: 38.5,
          medianUnitPrice: 44.0,
          minUnitPrice: 33.0,
          maxUnitPrice: 52.0,
          deltaAbsolute: -5.5,
          deltaPercent: -12.5,
          dataPointCount: 9,
          minimumDataPoints: 3,
        },
      },
      {
        id: "prod:toms-skildpadde-islagkage",
        name: "Toms Skildpadde Islagkage",
        brand: "Toms",
        unitPriceMin: 34.62,
        unitPriceMax: 34.62,
        packSizeDisplay: "1,3 l",
        priceVerdict: {
          status: "great",
          standardUnit: "l",
          currentUnitPrice: 34.62,
          medianUnitPrice: 45.0,
          minUnitPrice: 34.62,
          maxUnitPrice: 50.0,
          deltaAbsolute: -10.38,
          deltaPercent: -23.1,
          dataPointCount: 6,
          minimumDataPoints: 3,
        },
      },
      {
        id: "prod:premier-solbaer-islagkage",
        name: "Premier Is Kæmpe Solbær Islagkage",
        brand: "Premier Is",
        unitPriceMin: 40.91,
        unitPriceMax: 40.91,
        packSizeDisplay: "1,1 l",
        priceVerdict: null,
      },
    ],
    brand: null,
    categoryId: "frost",
    categoryName: "Frost & is",
    unitPriceMin: 34.62,
    unitPriceMax: 40.91,
    standardUnit: "l",
    minBuyQuantity: 1,
    packSizeDisplay: "1,1–1,3 l",
    nonMemberPrice: null,
    memberRequirement: null,
    priceVerdict: {
      status: "great",
      standardUnit: "l",
      currentUnitPrice: 34.62,
      medianUnitPrice: 45.0,
      minUnitPrice: 34.62,
      maxUnitPrice: 50.0,
      deltaAbsolute: -10.38,
      deltaPercent: -23.1,
      dataPointCount: 6,
      minimumDataPoints: 3,
    },
    nextWeekWarning: {
      kind: "product",
      upcomingOfferId: "rema-1000:upcoming:magnum",
      upcomingTitle: "Magnum Ispinde 6-pak",
      upcomingProductId: "prod:magnum-ispinde",
      upcomingProductName: "Magnum Ispinde",
      upcomingBrand: "Magnum",
      upcomingChainId: "rema-1000",
      upcomingChainName: "REMA 1000",
      upcomingChainColor: "#0055A5",
      upcomingValidFrom: "2026-12-27T00:00:00.000Z",
      upcomingValidTo: "2027-01-02T22:59:59.000Z",
      upcomingTotalPrice: 35,
      upcomingUnitPriceMin: 29.17,
      upcomingUnitPriceMax: 29.17,
      upcomingStandardUnit: "l",
      upcomingPackSizeDisplay: "1,2 l",
      upcomingMinBuyQuantity: 1,
      savingsPerUnit: 5.45,
      savingsPercent: 16,
    },
  };

  const bolognaOffer: OfferDto = {
    id: BOLOGNA_OFFER_ID,
    chainId: "rema-1000",
    chainName: "REMA 1000",
    chainColor: "#0055A5",
    circularId: "rema-1000:6haN9PCz",
    circularLabel: "Uge 53",
    externalId: "JmCLNWFllq3k6b3L2Q7nX",
    title: "REMA 1000 Bologna Italiensk is",
    description:
      "Ved køb af flere end 6 stk. pr. variant pr. dag er prisen op til 40.20 pr. stk. 750 ml. 33.33 pr. liter.",
    totalPrice: 25,
    prePrice: null,
    currency: "DKK",
    imageUrl:
      "https://image-transformer-api.tjek.com/?u=s3%3A%2F%2Fsgn-prd-assets%2Fuploads%2F6haN9PCz%2Fp-1.webp&w=600&x1r=0.02&x2r=0.49&y1r=0.41&y2r=0.7&s=2686516338a7b18b992c43ea0fd5dc55",
    validFrom: "2026-12-26T23:00:00.000Z",
    validTo: "2026-12-31T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [
      {
        id: "prod:rema-bologna-is",
        name: "REMA 1000 Bologna Italiensk is",
        brand: "REMA 1000",
        unitPriceMin: 33.33,
        unitPriceMax: 33.33,
        packSizeDisplay: "750 ml",
      },
    ],
    brand: "REMA 1000",
    categoryId: "frost",
    categoryName: "Frost & is",
    unitPriceMin: 33.33,
    unitPriceMax: 33.33,
    standardUnit: "l",
    minBuyQuantity: 1,
    packSizeDisplay: "750 ml",
    nonMemberPrice: null,
    memberRequirement: null,
    priceVerdict: {
      status: "great",
      standardUnit: "l",
      currentUnitPrice: 33.33,
      medianUnitPrice: 40.0,
      minUnitPrice: 33.33,
      maxUnitPrice: 46.67,
      deltaAbsolute: -6.67,
      deltaPercent: -16.7,
      dataPointCount: 7,
      minimumDataPoints: 3,
    },
    nextWeekWarning: null,
  };

  const bolognaAltOffer: OfferDto = {
    ...bolognaOffer,
    id: BOLOGNA_ALT_NETTO_ID,
    chainId: "netto",
    chainName: "Netto",
    chainColor: "#FFD200",
    title: "Italiensk is 750 ml (uden varianter i katalog)",
    totalPrice: 29,
    unitPriceMin: 38.67,
    unitPriceMax: 38.67,
    priceVerdict: {
      status: "average",
      standardUnit: "l",
      currentUnitPrice: 38.67,
      medianUnitPrice: 40.0,
      minUnitPrice: 33.33,
      maxUnitPrice: 46.67,
      deltaAbsolute: -1.33,
      deltaPercent: -3.3,
      dataPointCount: 7,
      minimumDataPoints: 3,
    },
  };

  const modenaOffer: OfferDto = {
    id: MODENA_OFFER_ID,
    chainId: "rema-1000",
    chainName: "REMA 1000",
    chainColor: "#0055A5",
    circularId: "rema-1000:6haN9PCz",
    circularLabel: "Uge 53",
    externalId: "Uo__cfQZX9pYDt7i04r4S",
    title: "REMA 1000 Modena Italiensk pizza",
    description:
      "Ved køb af flere end 6 stk. pr. variant pr. dag er prisen op til 34.95 pr. stk. Frost. 395-440 g.",
    totalPrice: 20,
    prePrice: null,
    currency: "DKK",
    imageUrl:
      "https://image-transformer-api.tjek.com/?u=s3%3A%2F%2Fsgn-prd-assets%2Fuploads%2F6haN9PCz%2Fp-27.webp&w=600&x1r=0.015&x2r=0.975&y1r=0.715&y2r=0.995&s=cecba37e63488da7f8f39db8f53f4c84",
    validFrom: "2026-12-26T23:00:00.000Z",
    validTo: "2026-12-31T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [
      {
        id: "prod:rema-modena-pizza",
        name: "REMA 1000 Modena Italiensk pizza",
        brand: "REMA 1000",
        unitPriceMin: 45.45,
        unitPriceMax: 50.63,
        packSizeDisplay: "395–440 g",
      },
    ],
    brand: "REMA 1000",
    categoryId: "frost",
    categoryName: "Frost & is",
    unitPriceMin: 45.45,
    unitPriceMax: 50.63,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "395–440 g",
    nonMemberPrice: null,
    memberRequirement: null,
    priceVerdict: {
      status: "good",
      standardUnit: "kg",
      currentUnitPrice: 45.45,
      medianUnitPrice: 55.0,
      minUnitPrice: 44.0,
      maxUnitPrice: 62.0,
      deltaAbsolute: -9.55,
      deltaPercent: -17.4,
      dataPointCount: 8,
      minimumDataPoints: 3,
    },
    nextWeekWarning: null,
  };

  const kalvOffer: OfferDto = {
    id: KALV_OFFER_ID,
    chainId: "rema-1000",
    chainName: "REMA 1000",
    chainColor: "#0055A5",
    circularId: "rema-1000:6haN9PCz",
    circularLabel: "Uge 53",
    externalId: "A6VAFMZtdBMqSo72vwLje",
    title: "Kalvemørbrad",
    description:
      "Velegnet til udskæring i bøffer. Med bimørbrad, frost. PR. ½ KG. Partivare.",
    totalPrice: 79.95,
    prePrice: null,
    currency: "DKK",
    imageUrl:
      "https://image-transformer-api.tjek.com/?u=s3%3A%2F%2Fsgn-prd-assets%2Fuploads%2F6haN9PCz%2Fp-1.webp&w=600&x1r=0.48&x2r=0.98&y1r=0.13&y2r=0.41&s=e0a55d70a2394ae313cc5ee4e53d190d",
    validFrom: "2026-12-26T23:00:00.000Z",
    validTo: "2026-12-31T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [
      {
        id: "prod:kalvemoerbrad",
        name: "Kalvemørbrad",
        brand: null,
        unitPriceMin: 159.9,
        unitPriceMax: 159.9,
        packSizeDisplay: "0,5 kg",
      },
    ],
    brand: null,
    categoryId: "koed",
    categoryName: "Kød & fjerkræ",
    unitPriceMin: 159.9,
    unitPriceMax: 159.9,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "0,5 kg",
    nonMemberPrice: null,
    memberRequirement: null,
    priceVerdict: null,
    nextWeekWarning: null,
  };

  const groups: ProductOfferGroupDto[] = [
    {
      productId: `offer:${MAGNUM_OFFER_ID}`,
      productName:
        "Magnum ispinde, Toms Skildpadde eller Premier Is Kæmpe Solbær islagkage",
      brand: null,
      categoryId: "frost",
      categoryName: "Frost & is",
      categorySortOrder: 1,
      bestOffer: magnumOffer,
      alternativeOffers: [],
      offerCount: 1,
      chainCount: 1,
      priceVerdict: magnumOffer.priceVerdict,
      nextWeekWarning: magnumOffer.nextWeekWarning,
    },
    {
      productId: "prod:rema-bologna-is",
      productName: "REMA 1000 Bologna Italiensk is",
      brand: "REMA 1000",
      categoryId: "frost",
      categoryName: "Frost & is",
      categorySortOrder: 1,
      bestOffer: bolognaOffer,
      alternativeOffers: [bolognaAltOffer],
      offerCount: 2,
      chainCount: 2,
      priceVerdict: bolognaOffer.priceVerdict,
      nextWeekWarning: null,
    },
    {
      productId: "prod:rema-modena-pizza",
      productName: "REMA 1000 Modena Italiensk pizza",
      brand: "REMA 1000",
      categoryId: "frost",
      categoryName: "Frost & is",
      categorySortOrder: 1,
      bestOffer: modenaOffer,
      alternativeOffers: [],
      offerCount: 1,
      chainCount: 1,
      priceVerdict: modenaOffer.priceVerdict,
      nextWeekWarning: null,
    },
    {
      productId: "prod:kalvemoerbrad",
      productName: "Kalvemørbrad",
      brand: null,
      categoryId: "koed",
      categoryName: "Kød & fjerkræ",
      categorySortOrder: 2,
      bestOffer: kalvOffer,
      alternativeOffers: [],
      offerCount: 1,
      chainCount: 1,
      priceVerdict: null,
      nextWeekWarning: null,
    },
  ];

  return {
    chains,
    categories,
    offersResponse: {
      groups,
      meta: {
        window: "current",
        sort: "category",
        goodOffersOnly: false,
        totalGroups: groups.length,
        totalOffers: groups.reduce((acc, g) => acc + g.offerCount, 0),
      },
    },
  };
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function createVariantsPrototypeFetch(): typeof fetch {
  const { chains, categories, offersResponse } = buildPrototypeData();

  return async (input) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
      window.location.origin,
    );
    const p = url.pathname;
    if (p === "/api/auth/session") {
      return jsonResponse({ authenticated: true, passwordRequired: false });
    }
    if (p === "/api/chains") {
      return jsonResponse({ chains });
    }
    if (p === "/api/categories") {
      return jsonResponse({ categories });
    }
    if (p === "/api/item-types") {
      return jsonResponse({ itemTypes: [] });
    }
    if (p === "/api/settings") {
      return jsonResponse({
        defaultChainIds: chains.map((c) => c.id),
        includeNonFood: false,
        tripPlanPriorityMode: "max_coverage_then_lowest_total",
        tripPlanMaxChains: 2,
        updatedAt: new Date().toISOString(),
      });
    }
    if (p === "/api/sync/status") {
      return jsonResponse({
        lastSuccessfulSyncAt: new Date().toISOString(),
        isStale: false,
        staleThresholdHours: 24,
        chains: [],
        isRunning: false,
        latestRun: null,
        autoSyncOnStale: false,
      });
    }
    if (p === "/api/offers") {
      return jsonResponse(offersResponse);
    }
    if (p === "/api/products") {
      return jsonResponse({ products: [] });
    }
    if (p.startsWith("/api/products/") && p.endsWith("/history")) {
      return jsonResponse({
        productId: "prod:rema-bologna-is",
        productName: "REMA 1000 Bologna Italiensk is",
        brand: "REMA 1000",
        categoryId: "frost",
        categoryName: "Frost & is",
        summary: {
          standardUnit: "l",
          medianUnitPrice: 40,
          minUnitPrice: 33.33,
          maxUnitPrice: 46.67,
          dataPointCount: 3,
          minimumDataPoints: 3,
          hasSufficientHistory: true,
          windowStart: "2026-01-01T00:00:00.000Z",
          windowEnd: "2026-12-31T00:00:00.000Z",
        },
        points: [],
      });
    }
    if (p === "/api/shopping-list") {
      return jsonResponse({
        entries: [],
        summary: {
          totalEntries: 0,
          uncheckedCount: 0,
          checkedCount: 0,
          estimatedTotal: 0,
        },
      });
    }
    if (p === "/api/watches") {
      return jsonResponse({ watches: [] });
    }
    if (p === "/api/watch-matches") {
      return jsonResponse({ matches: [], unreadCount: 0 });
    }
    if (p === "/api/alias-rules") {
      return jsonResponse({ rules: [] });
    }
    return jsonResponse({});
  };
}

export function ProductDetailSheetPrototypeHost() {
  const [variant, setVariant] = useState<DetailVariantsPlacementKey>(
    () => readPrototypeVariantParam() ?? "A",
  );
  const fetcher = useMemo(() => createVariantsPrototypeFetch(), []);

  const handleVariantChange = useCallback((next: DetailVariantsPlacementKey) => {
    setVariant(next);
    writePrototypeVariantParam(next);
  }, []);

  const contextValue = useMemo<VariantsPrototypeContextValue>(
    () => ({
      variant,
      // Auto-open the Alternative Offer so A vs B vs C is immediately clear
      initialOpenProductId: `offer:${MAGNUM_OFFER_ID}`,
      variantsByOfferId: PROTOTYPE_VARIANTS_BY_OFFER_ID,
    }),
    [variant],
  );

  return (
    <VariantsPrototypeContext.Provider value={contextValue}>
      <App fetchImpl={fetcher} />
      <PrototypeSwitcher
        variants={DETAIL_VARIANTS_PROTOTYPE_OPTIONS}
        current={variant}
        onChange={handleVariantChange}
        statusText="←/→ skifter · Luk arket for de andre 3 tilbud"
      />
    </VariantsPrototypeContext.Provider>
  );
}
