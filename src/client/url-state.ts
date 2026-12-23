import { defaultOfferSortForQuery } from "../shared/offer-filtering.js";
import type { OfferSortMode } from "../shared/types.js";
import type { ViewWindow } from "./components/FilterToolbar.js";

export type AppViewTab =
  | "offers"
  | "watch-matches"
  | "shopping-list"
  | "trip-plan";

export interface OfferUrlState {
  tab: AppViewTab;
  window: ViewWindow;
  q: string;
  categoryId: string;
  goodOffersOnly: boolean;
  sort: OfferSortMode;
}

const DEFAULT_URL_STATE: OfferUrlState = {
  tab: "offers",
  window: "current",
  q: "",
  categoryId: "",
  goodOffersOnly: false,
  sort: "category",
};

const VALID_TABS = new Set<string>([
  "offers",
  "watch-matches",
  "shopping-list",
  "trip-plan",
]);

const VALID_WINDOWS = new Set<string>(["current", "upcoming"]);

const VALID_SORTS = new Set<string>([
  "relevance",
  "category",
  "price_verdict",
  "unit_price",
  "total_price",
]);

function parseEnumParam<T extends string>(
  value: string | null,
  validValues: ReadonlySet<string>,
  fallback: T,
): T {
  if (value !== null && validValues.has(value)) {
    return value as T;
  }
  return fallback;
}

/** Read and validate initial Offer view state from window.location.search. */
export function readOfferUrlState(): OfferUrlState {
  if (typeof window === "undefined") {
    return { ...DEFAULT_URL_STATE };
  }
  const params = new URLSearchParams(window.location.search);
  const q = params.get("q") ?? DEFAULT_URL_STATE.q;
  const defaultSort = defaultOfferSortForQuery(q);
  const parsedSort = parseEnumParam<OfferSortMode>(
    params.get("sort"),
    VALID_SORTS,
    defaultSort,
  );
  const sort: OfferSortMode =
    parsedSort === "relevance" && q.trim().length === 0
      ? "category"
      : parsedSort;

  return {
    tab: parseEnumParam<AppViewTab>(
      params.get("tab"),
      VALID_TABS,
      DEFAULT_URL_STATE.tab,
    ),
    window: parseEnumParam<ViewWindow>(
      params.get("window"),
      VALID_WINDOWS,
      DEFAULT_URL_STATE.window,
    ),
    q,
    categoryId: params.get("categoryId")?.trim() ?? DEFAULT_URL_STATE.categoryId,
    goodOffersOnly: params.get("goodOffersOnly") === "true",
    sort,
  };
}

function setOrDeleteParam(
  params: URLSearchParams,
  key: string,
  value: string,
  defaultValue: string,
): void {
  if (value !== defaultValue && value.length > 0) {
    params.set(key, value);
  } else {
    params.delete(key);
  }
}

/** Synchronize Offer view state to window.location.search via history.replaceState. */
export function syncOfferUrlState(state: OfferUrlState): void {
  if (typeof window === "undefined") {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  setOrDeleteParam(params, "tab", state.tab, DEFAULT_URL_STATE.tab);
  setOrDeleteParam(params, "window", state.window, DEFAULT_URL_STATE.window);
  setOrDeleteParam(params, "q", state.q, DEFAULT_URL_STATE.q);
  setOrDeleteParam(
    params,
    "categoryId",
    state.categoryId,
    DEFAULT_URL_STATE.categoryId,
  );
  if (state.goodOffersOnly) {
    params.set("goodOffersOnly", "true");
  } else {
    params.delete("goodOffersOnly");
  }
  const effectiveDefaultSort = defaultOfferSortForQuery(state.q);
  const effectiveSort: OfferSortMode =
    state.q.trim().length === 0 && state.sort === "relevance"
      ? "category"
      : state.sort;
  setOrDeleteParam(params, "sort", effectiveSort, effectiveDefaultSort);

  const serialized = params.toString();
  const nextSearch = serialized ? `?${serialized}` : "";
  const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  if (nextUrl !== currentUrl) {
    window.history.replaceState(window.history.state, "", nextUrl);
  }
}
