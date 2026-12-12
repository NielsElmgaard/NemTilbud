import {
  type QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { filterAndSortProductGroups } from "../shared/offer-filtering.js";
import type {
  AliasRuleDto,
  AliasRulesResponse,
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  ClearShoppingListScope,
  CreateWatchRequest,
  OfferDto,
  OfferSortMode,
  OffersResponse,
  OptimizeTripPlanResponse,
  ProductOfferGroupDto,
  ProductsResponse,
  ProductSummaryDto,
  ShoppingListResponse,
  SyncStatusResponse,
  TripPlanPriorityMode,
  UpdateWatchRequest,
  WatchDto,
  WatchesResponse,
  WatchMatchesResponse,
} from "../shared/types.js";
import { AliasRulesModal } from "./components/AliasRulesModal.js";
import { ChainFilterBar } from "./components/ChainFilterBar.js";
import { FilterToolbar, type ViewWindow } from "./components/FilterToolbar.js";
import type { TargetProductOption } from "./components/OfferCorrectionControls.js";
import { ProductHistoryModal } from "./components/ProductHistoryModal.js";
import { ProductOfferCard } from "./components/ProductOfferCard.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { ShoppingListView } from "./components/ShoppingListView.js";
import { SyncStatusPanel } from "./components/SyncStatusPanel.js";
import { TripPlanView } from "./components/TripPlanView.js";
import {
  WatchesPanel,
  type WatchProductOption,
} from "./components/WatchesPanel.js";
import { WatchMatchesView } from "./components/WatchMatchesView.js";
import { formatSyncTimestamp } from "./format.js";
import { createAppQueryClient, offersQueryKey } from "./query-client.js";
import {
  type AppViewTab,
  readOfferUrlState,
  syncOfferUrlState,
} from "./url-state.js";

export interface AppProps {
  fetchImpl?: typeof fetch;
  queryClient?: QueryClient;
}

const EMPTY_GROUPS: ProductOfferGroupDto[] = [];

const EMPTY_WATCH_MATCHES: WatchMatchesResponse = {
  matches: [],
  unreadCount: 0,
  totalCount: 0,
};

const EMPTY_SHOPPING_LIST: ShoppingListResponse = {
  entries: [],
  summary: {
    totalEntries: 0,
    uncheckedEntries: 0,
    checkedEntries: 0,
    offerEntries: 0,
    freeTextEntries: 0,
    warningCount: 0,
  },
};

const defaultFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

function buildOffersQueryUrl(params: {
  window: ViewWindow;
  chainIds: string[] | null;
  includeNonFood: boolean;
}): string {
  const searchParams = new URLSearchParams();
  searchParams.set("window", params.window);
  searchParams.set(
    "includeNonFood",
    params.includeNonFood ? "true" : "false",
  );
  if (params.chainIds !== null) {
    searchParams.set("chainIds", params.chainIds.join(","));
  }
  return `/api/offers?${searchParams.toString()}`;
}

export function App({ fetchImpl, queryClient }: AppProps) {
  const [internalQueryClient] = useState(
    () => queryClient ?? createAppQueryClient(),
  );

  return (
    <QueryClientProvider client={internalQueryClient}>
      <AppContent fetchImpl={fetchImpl} />
    </QueryClientProvider>
  );
}

function AppContent({ fetchImpl }: { fetchImpl?: typeof fetch }) {
  const fetcher = fetchImpl ?? defaultFetch;
  const queryClient = useQueryClient();

  const [chains, setChains] = useState<ChainDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [defaultChainIds, setDefaultChainIds] = useState<string[]>([]);
  const [defaultIncludeNonFood, setDefaultIncludeNonFood] =
    useState<boolean>(false);
  const [defaultTripPlanPriorityMode, setDefaultTripPlanPriorityMode] =
    useState<TripPlanPriorityMode>("max_coverage_then_lowest_total");
  const [defaultTripPlanMaxChains, setDefaultTripPlanMaxChains] =
    useState<number>(2);

  const [initialUrlState] = useState(readOfferUrlState);
  const [activeChainIds, setActiveChainIds] = useState<string[] | null>(null);
  const [activeWindow, setActiveWindow] = useState<ViewWindow>(
    initialUrlState.window,
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    initialUrlState.categoryId,
  );
  const [searchQuery, setSearchQuery] = useState<string>(initialUrlState.q);
  const [sortMode, setSortMode] = useState<OfferSortMode>(initialUrlState.sort);
  const [goodOffersOnly, setGoodOffersOnly] = useState<boolean>(
    initialUrlState.goodOffersOnly,
  );
  const [includeNonFood, setIncludeNonFood] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<AppViewTab>(initialUrlState.tab);
  const [shoppingList, setShoppingList] =
    useState<ShoppingListResponse>(EMPTY_SHOPPING_LIST);
  const [addingOfferId, setAddingOfferId] = useState<string | null>(null);
  const [isUpdatingShoppingList, setIsUpdatingShoppingList] =
    useState<boolean>(false);

  const [tripPlanEligibleChainIds, setTripPlanEligibleChainIds] = useState<
    string[] | null
  >(null);
  const [tripPlanMaxChains, setTripPlanMaxChains] = useState<number>(2);
  const [tripPlanPriorityMode, setTripPlanPriorityMode] =
    useState<TripPlanPriorityMode>("max_coverage_then_lowest_total");
  const [tripPlan, setTripPlan] = useState<OptimizeTripPlanResponse | null>(
    null,
  );
  const [isLoadingTripPlan, setIsLoadingTripPlan] = useState<boolean>(false);
  const [isSavingTripPlanDefaults, setIsSavingTripPlanDefaults] =
    useState<boolean>(false);

  const [watches, setWatches] = useState<WatchDto[]>([]);
  const [watchMatches, setWatchMatches] =
    useState<WatchMatchesResponse>(EMPTY_WATCH_MATCHES);
  const [isUpdatingWatches, setIsUpdatingWatches] = useState<boolean>(false);
  const [convertingMatchId, setConvertingMatchId] = useState<number | null>(
    null,
  );

  const [allProducts, setAllProducts] = useState<ProductSummaryDto[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [isBootstrapped, setIsBootstrapped] = useState<boolean>(false);
  const [isBootstrapping, setIsBootstrapping] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false);
  const [historyTarget, setHistoryTarget] = useState<{
    productId: string;
    productName: string;
  } | null>(null);
  const [isAliasRulesOpen, setIsAliasRulesOpen] = useState<boolean>(false);
  const [aliasRules, setAliasRules] = useState<AliasRuleDto[]>([]);
  const [isLoadingAliasRules, setIsLoadingAliasRules] =
    useState<boolean>(false);
  const [deletingRuleId, setDeletingRuleId] = useState<number | null>(null);
  const [mergeSourceProduct, setMergeSourceProduct] = useState<{
    productId: string;
    productName: string;
  } | null>(null);
  const [isCorrectionSubmitting, setIsCorrectionSubmitting] =
    useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasAutoCheckedRef = useRef(false);
  const lastShoppingListKeyRef = useRef<string | null>(null);

  useEffect(() => {
    syncOfferUrlState({
      tab: activeTab,
      window: activeWindow,
      q: searchQuery,
      categoryId: selectedCategoryId,
      goodOffersOnly,
      sort: sortMode,
    });
  }, [
    activeTab,
    activeWindow,
    searchQuery,
    selectedCategoryId,
    goodOffersOnly,
    sortMode,
  ]);

  const offersQuery = useQuery({
    queryKey: offersQueryKey({
      window: activeWindow,
      chainIds: activeChainIds,
      includeNonFood,
    }),
    queryFn: async ({ signal }) => {
      const url = buildOffersQueryUrl({
        window: activeWindow,
        chainIds: activeChainIds,
        includeNonFood,
      });
      const offersRes = await fetcher(url, { signal });
      if (!offersRes.ok) {
        throw new Error(`Kunne ikke hente tilbud (${offersRes.status})`);
      }
      const data = (await offersRes.json()) as Partial<OffersResponse>;
      return Array.isArray(data.groups) ? data.groups : EMPTY_GROUPS;
    },
    enabled: isBootstrapped,
  });

  const rawGroups = offersQuery.data ?? EMPTY_GROUPS;

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const deferredCategoryId = useDeferredValue(selectedCategoryId);
  const deferredGoodOffersOnly = useDeferredValue(goodOffersOnly);
  const deferredSortMode = useDeferredValue(sortMode);

  const groups = useMemo(
    () =>
      filterAndSortProductGroups(rawGroups, {
        q: deferredSearchQuery,
        categoryId: deferredCategoryId,
        goodOffersOnly: deferredGoodOffersOnly,
        sort: deferredSortMode,
      }),
    [
      rawGroups,
      deferredSearchQuery,
      deferredCategoryId,
      deferredGoodOffersOnly,
      deferredSortMode,
    ],
  );

  const buildShoppingListQuery = useCallback(
    (chainIds: string[] | null, includeNonFoodFlag: boolean): string => {
      const params = new URLSearchParams();
      if (chainIds !== null) {
        params.set("chainIds", chainIds.join(","));
      }
      params.set("includeNonFood", includeNonFoodFlag ? "true" : "false");
      return `?${params.toString()}`;
    },
    [],
  );

  const fetchShoppingList = useCallback(
    async (
      params: { chainIds: string[] | null; includeNonFood: boolean },
      options?: { ignoreNotFound?: boolean },
    ) => {
      const query = buildShoppingListQuery(
        params.chainIds,
        params.includeNonFood,
      );
      const res = await fetcher(`/api/shopping-list${query}`);
      if (!res.ok) {
        if (options?.ignoreNotFound && res.status === 404) {
          return;
        }
        throw new Error(`Kunne ikke hente indkøbsliste (${res.status})`);
      }
      const data = (await res.json()) as ShoppingListResponse;
      setShoppingList(data);
    },
    [buildShoppingListQuery, fetcher],
  );

  const fetchSyncStatus = useCallback(async (): Promise<SyncStatusResponse> => {
    const statusRes = await fetcher("/api/sync/status");
    if (!statusRes.ok) {
      throw new Error(
        `Kunne ikke hente synkroniseringsstatus (${statusRes.status})`,
      );
    }
    const statusData = (await statusRes.json()) as SyncStatusResponse;
    setSyncStatus(statusData);
    return statusData;
  }, [fetcher]);

  const fetchProducts = useCallback(
    async (options?: { ignoreNotFound?: boolean }) => {
      const res = await fetcher("/api/products");
      if (!res.ok) {
        if (options?.ignoreNotFound && res.status === 404) {
          return;
        }
        throw new Error(`Kunne ikke hente produkter (${res.status})`);
      }
      const data = (await res.json()) as ProductsResponse;
      setAllProducts(data.products ?? []);
    },
    [fetcher],
  );

  const fetchWatches = useCallback(
    async (options?: { ignoreNotFound?: boolean }) => {
      const res = await fetcher("/api/watches");
      if (!res.ok) {
        if (options?.ignoreNotFound && res.status === 404) {
          return;
        }
        throw new Error(`Kunne ikke hente overvågninger (${res.status})`);
      }
      const data = (await res.json()) as WatchesResponse;
      setWatches(data.watches ?? []);
    },
    [fetcher],
  );

  const fetchWatchMatches = useCallback(
    async (options?: { ignoreNotFound?: boolean }) => {
      const res = await fetcher("/api/watch-matches");
      if (!res.ok) {
        if (options?.ignoreNotFound && res.status === 404) {
          return;
        }
        throw new Error(`Kunne ikke hente nye fund (${res.status})`);
      }
      const data = (await res.json()) as WatchMatchesResponse;
      setWatchMatches({
        matches: data.matches ?? [],
        unreadCount: data.unreadCount ?? 0,
        totalCount: data.totalCount ?? 0,
      });
    },
    [fetcher],
  );

  const triggerSync = useCallback(
    async (
      trigger: "manual" | "auto",
      params: {
        chainIds: string[] | null;
        includeNonFood: boolean;
      },
    ) => {
      setIsSyncing(true);
      setErrorMessage(null);
      try {
        const res = await fetcher("/api/sync", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ trigger }),
        });

        if (!res.ok) {
          throw new Error(`Opdatering af tilbud fejlede (${res.status})`);
        }

        await Promise.all([
          fetchSyncStatus(),
          queryClient.invalidateQueries({ queryKey: ["offers"] }),
          fetchProducts({ ignoreNotFound: true }),
          fetchShoppingList(
            {
              chainIds: params.chainIds,
              includeNonFood: params.includeNonFood,
            },
            { ignoreNotFound: true },
          ),
          fetchWatchMatches({ ignoreNotFound: true }),
        ]);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Der opstod en fejl under opdatering af tilbud.",
        );
      } finally {
        setIsSyncing(false);
      }
    },
    [
      fetcher,
      fetchProducts,
      fetchShoppingList,
      fetchSyncStatus,
      fetchWatchMatches,
      queryClient,
    ],
  );

  // Initial bootstrap: sync status, chains, categories, settings
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setIsBootstrapping(true);
      setErrorMessage(null);
      try {
        const [statusRes, chainsRes, categoriesRes, settingsRes] =
          await Promise.all([
            fetcher("/api/sync/status"),
            fetcher("/api/chains"),
            fetcher("/api/categories"),
            fetcher("/api/settings"),
          ]);

        if (!statusRes.ok) {
          throw new Error(
            `Kunne ikke hente synkroniseringsstatus (${statusRes.status})`,
          );
        }

        const statusData = (await statusRes.json()) as SyncStatusResponse;
        let loadedChains: ChainDto[] = [];
        if (chainsRes.ok) {
          const chainsBody = (await chainsRes.json()) as { chains: ChainDto[] };
          loadedChains = chainsBody.chains ?? [];
        }

        let loadedCategories: CategoryDto[] = [];
        if (categoriesRes.ok) {
          const catBody = (await categoriesRes.json()) as {
            categories: CategoryDto[];
          };
          loadedCategories = catBody.categories ?? [];
        }

        let loadedSettings: AppSettingsDto | null = null;
        if (settingsRes.ok) {
          loadedSettings = (await settingsRes.json()) as AppSettingsDto;
        }

        const initialChainIds = loadedSettings
          ? loadedSettings.defaultChainIds
          : loadedChains.length > 0
            ? loadedChains.map((c) => c.id)
            : null;
        const initialIncludeNonFood = loadedSettings?.includeNonFood ?? false;
        const initialTripPlanPriorityMode: TripPlanPriorityMode =
          loadedSettings?.tripPlanPriorityMode ??
          "max_coverage_then_lowest_total";
        const initialTripPlanMaxChains =
          loadedSettings?.tripPlanMaxChains ?? 2;

        if (!cancelled) {
          lastShoppingListKeyRef.current = JSON.stringify({
            chainIds: initialChainIds,
            includeNonFood: initialIncludeNonFood,
          });
          setSyncStatus(statusData);
          setChains(loadedChains);
          setCategories(loadedCategories);
          setDefaultChainIds(initialChainIds ?? []);
          setDefaultIncludeNonFood(initialIncludeNonFood);
          setDefaultTripPlanPriorityMode(initialTripPlanPriorityMode);
          setDefaultTripPlanMaxChains(initialTripPlanMaxChains);
          setActiveChainIds(initialChainIds);
          setIncludeNonFood(initialIncludeNonFood);
          setTripPlanEligibleChainIds(initialChainIds);
          setTripPlanPriorityMode(initialTripPlanPriorityMode);
          setTripPlanMaxChains(initialTripPlanMaxChains);
        }

        await Promise.all([
          fetchProducts({ ignoreNotFound: true }),
          fetchShoppingList(
            {
              chainIds: initialChainIds,
              includeNonFood: initialIncludeNonFood,
            },
            { ignoreNotFound: true },
          ),
          fetchWatches({ ignoreNotFound: true }),
          fetchWatchMatches({ ignoreNotFound: true }),
        ]);

        if (
          !cancelled &&
          !hasAutoCheckedRef.current &&
          statusData.isStale
        ) {
          hasAutoCheckedRef.current = true;
          await triggerSync("auto", {
            chainIds: initialChainIds,
            includeNonFood: initialIncludeNonFood,
          });
        } else {
          hasAutoCheckedRef.current = true;
        }

        if (!cancelled) {
          setIsBootstrapped(true);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Kunne ikke indlæse tilbud.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsBootstrapping(false);
        }
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [
    fetcher,
    fetchProducts,
    fetchShoppingList,
    fetchWatches,
    fetchWatchMatches,
    triggerSync,
  ]);

  // Refetch Shopping List only when activeChainIds or includeNonFood change after bootstrap
  useEffect(() => {
    if (!isBootstrapped) {
      return;
    }

    const nextKey = JSON.stringify({
      chainIds: activeChainIds,
      includeNonFood,
    });
    if (lastShoppingListKeyRef.current === nextKey) {
      return;
    }
    lastShoppingListKeyRef.current = nextKey;

    void fetchShoppingList(
      { chainIds: activeChainIds, includeNonFood },
      { ignoreNotFound: true },
    );
  }, [isBootstrapped, activeChainIds, includeNonFood, fetchShoppingList]);

  const fetchTripPlan = useCallback(
    async (params: {
      eligibleChainIds: string[] | null;
      maxChains: number;
      priorityMode: TripPlanPriorityMode;
      includeNonFood: boolean;
    }) => {
      setIsLoadingTripPlan(true);
      setErrorMessage(null);
      try {
        const res = await fetcher("/api/trip-plan/optimize", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(params.eligibleChainIds && params.eligibleChainIds.length > 0
              ? { eligibleChainIds: params.eligibleChainIds }
              : {}),
            maxChains: params.maxChains,
            priorityMode: params.priorityMode,
            includeNonFood: params.includeNonFood,
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(
            errBody.error ?? `Kunne ikke beregne indkøbsplan (${res.status})`,
          );
        }
        const data = (await res.json()) as OptimizeTripPlanResponse;
        setTripPlan(data);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke beregne indkøbsplan.",
        );
      } finally {
        setIsLoadingTripPlan(false);
      }
    },
    [fetcher],
  );

  // Optimize Trip Plan whenever the Indkøbsplan tab is active and inputs change
  useEffect(() => {
    if (!isBootstrapped || activeTab !== "trip-plan") {
      return;
    }
    void fetchTripPlan({
      eligibleChainIds: tripPlanEligibleChainIds,
      maxChains: tripPlanMaxChains,
      priorityMode: tripPlanPriorityMode,
      includeNonFood,
    });
  }, [
    isBootstrapped,
    activeTab,
    tripPlanEligibleChainIds,
    tripPlanMaxChains,
    tripPlanPriorityMode,
    includeNonFood,
    shoppingList,
    fetchTripPlan,
  ]);

  const handleManualRefresh = () => {
    void triggerSync("manual", {
      chainIds: activeChainIds,
      includeNonFood,
    });
  };

  const handleToggleChain = (chainId: string) => {
    setActiveChainIds((prev) => {
      const current = prev ?? chains.map((c) => c.id);
      return current.includes(chainId)
        ? current.filter((id) => id !== chainId)
        : [...current, chainId];
    });
  };

  const handleResetChains = () => {
    setActiveChainIds([...defaultChainIds]);
  };

  const handleToggleTripPlanChain = (chainId: string) => {
    setTripPlanEligibleChainIds((prev) => {
      const current = prev ?? chains.map((c) => c.id);
      if (current.includes(chainId)) {
        if (current.length <= 1) {
          return current;
        }
        return current.filter((id) => id !== chainId);
      }
      return [...current, chainId];
    });
  };

  const handleSaveTripPlanDefaults = async () => {
    setIsSavingTripPlanDefaults(true);
    setErrorMessage(null);
    try {
      const res = await fetcher("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tripPlanPriorityMode,
          tripPlanMaxChains,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errBody.error ?? `Kunne ikke gemme indstillinger (${res.status})`,
        );
      }
      const saved = (await res.json()) as AppSettingsDto;
      setDefaultTripPlanPriorityMode(saved.tripPlanPriorityMode);
      setDefaultTripPlanMaxChains(saved.tripPlanMaxChains);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Kunne ikke gemme standarder for indkøbsplan.",
      );
    } finally {
      setIsSavingTripPlanDefaults(false);
    }
  };

  const handleSaveSettings = async (next: {
    defaultChainIds: string[];
    includeNonFood: boolean;
    tripPlanPriorityMode: TripPlanPriorityMode;
    tripPlanMaxChains: number;
  }) => {
    setIsSavingSettings(true);
    setErrorMessage(null);
    try {
      const res = await fetcher("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errBody.error ?? `Kunne ikke gemme indstillinger (${res.status})`,
        );
      }
      const saved = (await res.json()) as AppSettingsDto;
      setDefaultChainIds(saved.defaultChainIds);
      setDefaultIncludeNonFood(saved.includeNonFood);
      setDefaultTripPlanPriorityMode(saved.tripPlanPriorityMode);
      setDefaultTripPlanMaxChains(saved.tripPlanMaxChains);
      setActiveChainIds(saved.defaultChainIds);
      setIncludeNonFood(saved.includeNonFood);
      setTripPlanEligibleChainIds(saved.defaultChainIds);
      setTripPlanPriorityMode(saved.tripPlanPriorityMode);
      setTripPlanMaxChains(saved.tripPlanMaxChains);
      setIsSettingsOpen(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Kunne ikke gemme indstillinger.",
      );
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleAddOfferToShoppingList = useCallback(
    async (offer: OfferDto) => {
      setAddingOfferId(offer.id);
      setErrorMessage(null);
      try {
        const query = buildShoppingListQuery(activeChainIds, includeNonFood);
        const res = await fetcher(`/api/shopping-list${query}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "offer",
            selectedOfferId: offer.id,
          }),
        });
        if (!res.ok) {
          throw new Error(
            `Kunne ikke tilføje tilbud til indkøbsliste (${res.status})`,
          );
        }
        await fetchShoppingList({
          chainIds: activeChainIds,
          includeNonFood,
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke tilføje tilbud til indkøbsliste.",
        );
      } finally {
        setAddingOfferId(null);
      }
    },
    [
      activeChainIds,
      buildShoppingListQuery,
      fetcher,
      fetchShoppingList,
      includeNonFood,
    ],
  );

  const handleAddFreeTextEntry = useCallback(
    async (label: string) => {
      setIsUpdatingShoppingList(true);
      setErrorMessage(null);
      try {
        const res = await fetcher("/api/shopping-list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "free_text", label }),
        });
        if (!res.ok) {
          throw new Error(`Kunne ikke tilføje vare (${res.status})`);
        }
        await fetchShoppingList({
          chainIds: activeChainIds,
          includeNonFood,
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke tilføje vare til indkøbsliste.",
        );
      } finally {
        setIsUpdatingShoppingList(false);
      }
    },
    [activeChainIds, fetcher, fetchShoppingList, includeNonFood],
  );

  const handleUpdateShoppingListQuantity = useCallback(
    async (id: number, quantity: number) => {
      setIsUpdatingShoppingList(true);
      setErrorMessage(null);
      try {
        const query = buildShoppingListQuery(activeChainIds, includeNonFood);
        const res = await fetcher(`/api/shopping-list/${id}${query}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ quantity }),
        });
        if (!res.ok) {
          throw new Error(`Kunne ikke opdatere antal (${res.status})`);
        }
        await fetchShoppingList({
          chainIds: activeChainIds,
          includeNonFood,
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke opdatere antal på indkøbsliste.",
        );
      } finally {
        setIsUpdatingShoppingList(false);
      }
    },
    [
      activeChainIds,
      buildShoppingListQuery,
      fetcher,
      fetchShoppingList,
      includeNonFood,
    ],
  );

  const handleToggleShoppingListChecked = useCallback(
    async (id: number, checked: boolean) => {
      setIsUpdatingShoppingList(true);
      setErrorMessage(null);
      try {
        const query = buildShoppingListQuery(activeChainIds, includeNonFood);
        const res = await fetcher(`/api/shopping-list/${id}${query}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ checked }),
        });
        if (!res.ok) {
          throw new Error(`Kunne ikke opdatere status (${res.status})`);
        }
        await fetchShoppingList({
          chainIds: activeChainIds,
          includeNonFood,
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke opdatere indkøbsliste.",
        );
      } finally {
        setIsUpdatingShoppingList(false);
      }
    },
    [
      activeChainIds,
      buildShoppingListQuery,
      fetcher,
      fetchShoppingList,
      includeNonFood,
    ],
  );

  const handleDeleteShoppingListEntry = useCallback(
    async (id: number) => {
      setIsUpdatingShoppingList(true);
      setErrorMessage(null);
      try {
        const res = await fetcher(`/api/shopping-list/${id}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          throw new Error(`Kunne ikke fjerne vare (${res.status})`);
        }
        await fetchShoppingList({
          chainIds: activeChainIds,
          includeNonFood,
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke fjerne vare fra indkøbsliste.",
        );
      } finally {
        setIsUpdatingShoppingList(false);
      }
    },
    [activeChainIds, fetcher, fetchShoppingList, includeNonFood],
  );

  const handleClearShoppingList = useCallback(
    async (scope: ClearShoppingListScope) => {
      setIsUpdatingShoppingList(true);
      setErrorMessage(null);
      try {
        const res = await fetcher(`/api/shopping-list?scope=${scope}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          throw new Error(`Kunne ikke rydde indkøbsliste (${res.status})`);
        }
        await fetchShoppingList({
          chainIds: activeChainIds,
          includeNonFood,
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke rydde indkøbsliste.",
        );
      } finally {
        setIsUpdatingShoppingList(false);
      }
    },
    [activeChainIds, fetcher, fetchShoppingList, includeNonFood],
  );

  const handleCreateWatch = useCallback(
    async (payload: CreateWatchRequest): Promise<boolean> => {
      setIsUpdatingWatches(true);
      setErrorMessage(null);
      try {
        const res = await fetcher("/api/watches", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(
            errBody.error ?? `Kunne ikke oprette overvågning (${res.status})`,
          );
        }
        await fetchWatches();
        return true;
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke oprette overvågning.",
        );
        return false;
      } finally {
        setIsUpdatingWatches(false);
      }
    },
    [fetcher, fetchWatches],
  );

  const handleUpdateWatch = useCallback(
    async (id: number, payload: UpdateWatchRequest): Promise<boolean> => {
      setIsUpdatingWatches(true);
      setErrorMessage(null);
      try {
        const res = await fetcher(`/api/watches/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(
            errBody.error ?? `Kunne ikke opdatere overvågning (${res.status})`,
          );
        }
        await fetchWatches();
        return true;
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke opdatere overvågning.",
        );
        return false;
      } finally {
        setIsUpdatingWatches(false);
      }
    },
    [fetcher, fetchWatches],
  );

  const handleToggleWatchActive = useCallback(
    (watch: WatchDto) => {
      void handleUpdateWatch(watch.id, { isActive: !watch.isActive });
    },
    [handleUpdateWatch],
  );

  const handleDeleteWatch = useCallback(
    async (id: number) => {
      setIsUpdatingWatches(true);
      setErrorMessage(null);
      try {
        const res = await fetcher(`/api/watches/${id}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          throw new Error(`Kunne ikke slette overvågning (${res.status})`);
        }
        await Promise.all([fetchWatches(), fetchWatchMatches()]);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke slette overvågning.",
        );
      } finally {
        setIsUpdatingWatches(false);
      }
    },
    [fetcher, fetchWatches, fetchWatchMatches],
  );

  const handleMarkWatchMatchSeen = useCallback(
    async (matchId: number) => {
      setIsUpdatingWatches(true);
      setErrorMessage(null);
      try {
        const res = await fetcher(`/api/watch-matches/${matchId}/seen`, {
          method: "PATCH",
        });
        if (!res.ok) {
          throw new Error(`Kunne ikke markere fund som set (${res.status})`);
        }
        await fetchWatchMatches();
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke markere fund som set.",
        );
      } finally {
        setIsUpdatingWatches(false);
      }
    },
    [fetcher, fetchWatchMatches],
  );

  const handleMarkAllWatchMatchesSeen = useCallback(async () => {
    setIsUpdatingWatches(true);
    setErrorMessage(null);
    try {
      const res = await fetcher("/api/watch-matches/mark-all-seen", {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error(`Kunne ikke markere alle som set (${res.status})`);
      }
      await fetchWatchMatches();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Kunne ikke markere alle fund som set.",
      );
    } finally {
      setIsUpdatingWatches(false);
    }
  }, [fetcher, fetchWatchMatches]);

  const handleAddWatchMatchToShoppingList = useCallback(
    async (matchId: number) => {
      setConvertingMatchId(matchId);
      setErrorMessage(null);
      try {
        const query = buildShoppingListQuery(activeChainIds, includeNonFood);
        const res = await fetcher(
          `/api/watch-matches/${matchId}/to-shopping-list${query}`,
          { method: "POST" },
        );
        if (!res.ok) {
          throw new Error(
            `Kunne ikke tilføje fund til indkøbsliste (${res.status})`,
          );
        }
        await fetchShoppingList({
          chainIds: activeChainIds,
          includeNonFood,
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Kunne ikke tilføje fund til indkøbsliste.",
        );
      } finally {
        setConvertingMatchId(null);
      }
    },
    [
      activeChainIds,
      buildShoppingListQuery,
      fetcher,
      fetchShoppingList,
      includeNonFood,
    ],
  );

  const shoppingListQuantitiesByOfferId = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of shoppingList.entries) {
      if (entry.kind === "offer" && !entry.checked && entry.selectedOfferId) {
        map.set(
          entry.selectedOfferId,
          (map.get(entry.selectedOfferId) ?? 0) + entry.quantity,
        );
      }
    }
    return map;
  }, [shoppingList.entries]);

  const fetchAliasRules = useCallback(async () => {
    setIsLoadingAliasRules(true);
    try {
      const res = await fetcher("/api/alias-rules");
      if (!res.ok) {
        throw new Error(`Kunne ikke hente aliasregler (${res.status})`);
      }
      const body = (await res.json()) as AliasRulesResponse;
      setAliasRules(body.rules ?? []);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Kunne ikke hente gemte aliasregler.",
      );
    } finally {
      setIsLoadingAliasRules(false);
    }
  }, [fetcher]);

  const handleToggleAliasRules = () => {
    setIsAliasRulesOpen((prev) => {
      const next = !prev;
      if (next) {
        void fetchAliasRules();
      }
      return next;
    });
  };

  const reloadCurrentOffers = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["offers"] }),
      fetchProducts({ ignoreNotFound: true }),
      fetchShoppingList(
        { chainIds: activeChainIds, includeNonFood },
        { ignoreNotFound: true },
      ),
    ]);
  }, [
    activeChainIds,
    includeNonFood,
    fetchProducts,
    fetchShoppingList,
    queryClient,
  ]);

  const handleConfirmMerge = async (targetProductId: string) => {
    if (!mergeSourceProduct) {
      return;
    }
    setIsCorrectionSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetcher("/api/alias-rules/merge-products", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceProductId: mergeSourceProduct.productId,
          targetProductId,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errBody.error ?? `Kunne ikke sammensmelte produkter (${res.status})`,
        );
      }
      setMergeSourceProduct(null);
      await reloadCurrentOffers();
      if (isAliasRulesOpen) {
        await fetchAliasRules();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Kunne ikke sammensmelte produkter.",
      );
    } finally {
      setIsCorrectionSubmitting(false);
    }
  };

  const handleReassignCategory = async (
    productId: string,
    targetCategoryId: string,
  ) => {
    setIsCorrectionSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetcher("/api/alias-rules/reassign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId, targetCategoryId }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errBody.error ?? `Kunne ikke skifte kategori (${res.status})`,
        );
      }
      await reloadCurrentOffers();
      if (isAliasRulesOpen) {
        await fetchAliasRules();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Kunne ikke skifte kategori.",
      );
    } finally {
      setIsCorrectionSubmitting(false);
    }
  };

  const handleReassignOfferCategory = async (
    offerId: string,
    targetCategoryId: string,
  ) => {
    setIsCorrectionSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetcher("/api/alias-rules/reassign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ offerId, targetCategoryId }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errBody.error ?? `Kunne ikke skifte kategori (${res.status})`,
        );
      }
      await reloadCurrentOffers();
      if (isAliasRulesOpen) {
        await fetchAliasRules();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Kunne ikke skifte kategori.",
      );
    } finally {
      setIsCorrectionSubmitting(false);
    }
  };

  const handleReassignOfferToProduct = async (
    offerId: string,
    targetProductId: string,
  ) => {
    setIsCorrectionSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetcher("/api/alias-rules/reassign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ offerId, targetProductId }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errBody.error ?? `Kunne ikke flytte tilbud (${res.status})`,
        );
      }
      await reloadCurrentOffers();
      if (isAliasRulesOpen) {
        await fetchAliasRules();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Kunne ikke flytte tilbud.",
      );
    } finally {
      setIsCorrectionSubmitting(false);
    }
  };

  const handleDeleteAliasRule = async (ruleId: number) => {
    setDeletingRuleId(ruleId);
    setErrorMessage(null);
    try {
      const res = await fetcher(`/api/alias-rules/${ruleId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errBody.error ?? `Kunne ikke slette aliasregel (${res.status})`,
        );
      }
      setAliasRules((prev) => prev.filter((rule) => rule.id !== ruleId));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Kunne ikke slette aliasregel.",
      );
    } finally {
      setDeletingRuleId(null);
    }
  };

  const availableTargetProducts: TargetProductOption[] = useMemo(() => {
    const byId = new Map<string, TargetProductOption>();
    for (const product of allProducts) {
      byId.set(product.id, {
        productId: product.id,
        productName: product.name,
        categoryName: product.categoryName,
      });
    }
    for (const group of rawGroups) {
      if (!group.productId.startsWith("offer:") && !byId.has(group.productId)) {
        byId.set(group.productId, {
          productId: group.productId,
          productName: group.productName,
          categoryName: group.categoryName,
        });
      }
    }
    return [...byId.values()].sort((a, b) =>
      a.productName.localeCompare(b.productName, "da-DK"),
    );
  }, [allProducts, rawGroups]);

  const watchProductOptions: WatchProductOption[] = useMemo(() => {
    const byId = new Map<string, WatchProductOption>();
    for (const product of allProducts) {
      byId.set(product.id, {
        productId: product.id,
        productName: product.name,
        brand: product.brand,
      });
    }
    for (const group of rawGroups) {
      if (!group.productId.startsWith("offer:") && !byId.has(group.productId)) {
        byId.set(group.productId, {
          productId: group.productId,
          productName: group.productName,
          brand: group.brand,
        });
      }
    }
    return [...byId.values()].sort((a, b) =>
      a.productName.localeCompare(b.productName, "da-DK"),
    );
  }, [allProducts, rawGroups]);

  const groupedByCategory = useMemo(() => {
    if (sortMode !== "category" || selectedCategoryId) {
      return null;
    }
    const sections: Array<{
      categoryId: string;
      categoryName: string;
      items: ProductOfferGroupDto[];
    }> = [];
    const byId = new Map<string, (typeof sections)[number]>();
    for (const group of groups) {
      const existing = byId.get(group.categoryId);
      if (existing) {
        existing.items.push(group);
      } else {
        const section = {
          categoryId: group.categoryId,
          categoryName: group.categoryName,
          items: [group],
        };
        byId.set(group.categoryId, section);
        sections.push(section);
      }
    }
    return sections;
  }, [groups, sortMode, selectedCategoryId]);

  const headingLabel =
    activeWindow === "upcoming"
      ? `Kommende tilbud (${groups.length})`
      : `Aktuelle tilbud (${groups.length})`;

  const isLoading = isBootstrapping || offersQuery.isPending;
  const displayedError =
    errorMessage ??
    (offersQuery.error instanceof Error
      ? offersQuery.error.message
      : offersQuery.error
        ? "Kunne ikke hente tilbud."
        : null);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="brand-title">NemTilbud</h1>
          <p className="brand-subtitle">
            Samlet oversigt over ugens dagligvaretilbud
          </p>
        </div>

        <div className="header-actions">
          <span className="sync-meta">
            Senest opdateret:{" "}
            <strong>
              {formatSyncTimestamp(syncStatus?.lastSuccessfulSyncAt ?? null)}
            </strong>
          </span>
          {chains.length > 0 ? (
            <>
              <button
                type="button"
                className="secondary-button"
                onClick={handleToggleAliasRules}
              >
                Aliasregler
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setIsSettingsOpen((prev) => !prev)}
              >
                Indstillinger
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="refresh-button"
            onClick={handleManualRefresh}
            disabled={isSyncing}
          >
            {isSyncing ? "Opdaterer..." : "Opdater tilbud"}
          </button>
        </div>
      </header>

      {displayedError ? (
        <div role="alert" className="alert-banner">
          {displayedError}
        </div>
      ) : null}

      {isSettingsOpen && chains.length > 0 ? (
        <SettingsModal
          chains={chains}
          defaultChainIds={defaultChainIds}
          defaultIncludeNonFood={defaultIncludeNonFood}
          defaultTripPlanPriorityMode={defaultTripPlanPriorityMode}
          defaultTripPlanMaxChains={defaultTripPlanMaxChains}
          isSaving={isSavingSettings}
          onSave={handleSaveSettings}
          onClose={() => setIsSettingsOpen(false)}
        />
      ) : null}

      {isAliasRulesOpen ? (
        <AliasRulesModal
          rules={aliasRules}
          isLoading={isLoadingAliasRules}
          deletingRuleId={deletingRuleId}
          onDeleteRule={handleDeleteAliasRule}
          onClose={() => setIsAliasRulesOpen(false)}
        />
      ) : null}

      {syncStatus ? <SyncStatusPanel syncStatus={syncStatus} /> : null}

      <nav className="app-tabs" role="tablist" aria-label="Hovednavigation">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "offers"}
          className={`app-tab ${activeTab === "offers" ? "is-active" : ""}`}
          onClick={() => setActiveTab("offers")}
        >
          Tilbud
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "watch-matches"}
          className={`app-tab ${
            activeTab === "watch-matches" ? "is-active" : ""
          }`}
          onClick={() => setActiveTab("watch-matches")}
        >
          <span>Nye fund</span>
          {watchMatches.unreadCount > 0 ? (
            <span className="app-tab-badge app-tab-badge--unread">
              {watchMatches.unreadCount}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "shopping-list"}
          className={`app-tab ${
            activeTab === "shopping-list" ? "is-active" : ""
          }`}
          onClick={() => setActiveTab("shopping-list")}
        >
          <span>Indkøbsliste</span>
          {shoppingList.summary.uncheckedEntries > 0 ? (
            <span className="app-tab-badge">
              {shoppingList.summary.uncheckedEntries}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "trip-plan"}
          className={`app-tab ${activeTab === "trip-plan" ? "is-active" : ""}`}
          onClick={() => setActiveTab("trip-plan")}
        >
          Indkøbsplan
        </button>
      </nav>

      <main>
        {activeTab === "watch-matches" ? (
          <div className="watches-tab-layout">
            <WatchMatchesView
              matches={watchMatches.matches}
              unreadCount={watchMatches.unreadCount}
              isBusy={isUpdatingWatches}
              convertingMatchId={convertingMatchId}
              shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
              onMarkSeen={(matchId) => void handleMarkWatchMatchSeen(matchId)}
              onMarkAllSeen={() => void handleMarkAllWatchMatchesSeen()}
              onAddMatchToShoppingList={(matchId) =>
                void handleAddWatchMatchToShoppingList(matchId)
              }
            />
            <WatchesPanel
              watches={watches}
              chains={chains}
              categories={categories}
              products={watchProductOptions}
              isBusy={isUpdatingWatches}
              onCreateWatch={handleCreateWatch}
              onUpdateWatch={handleUpdateWatch}
              onToggleWatchActive={handleToggleWatchActive}
              onDeleteWatch={(id) => void handleDeleteWatch(id)}
            />
          </div>
        ) : activeTab === "shopping-list" ? (
          <ShoppingListView
            entries={shoppingList.entries}
            summary={shoppingList.summary}
            isBusy={isUpdatingShoppingList}
            onAddFreeText={handleAddFreeTextEntry}
            onUpdateQuantity={handleUpdateShoppingListQuantity}
            onToggleChecked={handleToggleShoppingListChecked}
            onDeleteEntry={handleDeleteShoppingListEntry}
            onClearEntries={handleClearShoppingList}
          />
        ) : activeTab === "trip-plan" ? (
          <TripPlanView
            chains={chains}
            eligibleChainIds={
              tripPlanEligibleChainIds ?? chains.map((c) => c.id)
            }
            maxChains={tripPlanMaxChains}
            priorityMode={tripPlanPriorityMode}
            plan={tripPlan}
            isLoading={isLoadingTripPlan}
            isSavingDefaults={isSavingTripPlanDefaults}
            onToggleEligibleChain={handleToggleTripPlanChain}
            onMaxChainsChange={setTripPlanMaxChains}
            onPriorityModeChange={setTripPlanPriorityMode}
            onRefreshPlan={() =>
              void fetchTripPlan({
                eligibleChainIds: tripPlanEligibleChainIds,
                maxChains: tripPlanMaxChains,
                priorityMode: tripPlanPriorityMode,
                includeNonFood,
              })
            }
            onSaveDefaults={handleSaveTripPlanDefaults}
          />
        ) : (
          <>
            <ChainFilterBar
              chains={chains}
              activeChainIds={activeChainIds ?? chains.map((c) => c.id)}
              defaultChainIds={defaultChainIds}
              onToggleChain={handleToggleChain}
              onResetToDefaults={handleResetChains}
            />

            <FilterToolbar
              window={activeWindow}
              onWindowChange={setActiveWindow}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              categories={categories}
              selectedCategoryId={selectedCategoryId}
              onCategoryChange={setSelectedCategoryId}
              sortMode={sortMode}
              onSortChange={setSortMode}
              goodOffersOnly={goodOffersOnly}
              onGoodOffersOnlyChange={setGoodOffersOnly}
              includeNonFood={includeNonFood}
              onIncludeNonFoodChange={setIncludeNonFood}
            />

            <div className="toolbar">
              <h2 className="section-heading">{headingLabel}</h2>
            </div>

            {mergeSourceProduct ? (
              <div className="merge-banner" role="status">
                <span>
                  Vælg et produkt at sammensmelte{" "}
                  <strong>&quot;{mergeSourceProduct.productName}&quot;</strong>{" "}
                  med.
                </span>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setMergeSourceProduct(null)}
                  disabled={isCorrectionSubmitting}
                >
                  Annuller
                </button>
              </div>
            ) : null}

            {isLoading && groups.length === 0 ? (
              <div className="empty-state">Henter tilbud...</div>
            ) : groups.length === 0 ? (
              <div className="empty-state">
                {activeChainIds !== null && activeChainIds.length === 0
                  ? "Ingen kæder valgt. Slå en eller flere kæder til ovenfor for at se tilbud."
                  : activeWindow === "upcoming"
                    ? "Ingen kommende tilbud fundet for dine valgte filtre."
                    : 'Ingen aktuelle tilbud fundet. Prøv at justere dine filtre eller klik på "Opdater tilbud".'}
              </div>
            ) : groupedByCategory && groupedByCategory.length > 1 ? (
              <div className="category-sections">
                {groupedByCategory.map((section) => (
                  <section
                    key={section.categoryId}
                    className="category-section"
                  >
                    <h3 className="category-section-heading">
                      {section.categoryName}{" "}
                      <span className="category-count">
                        ({section.items.length})
                      </span>
                    </h3>
                    <div className="offers-grid">
                      {section.items.map((group) => (
                        <ProductOfferCard
                          key={group.productId}
                          group={group}
                          onAddOfferToShoppingList={
                            handleAddOfferToShoppingList
                          }
                          shoppingListQuantitiesByOfferId={
                            shoppingListQuantitiesByOfferId
                          }
                          addingOfferId={addingOfferId}
                          onOpenHistory={(productId, productName) =>
                            setHistoryTarget({ productId, productName })
                          }
                          categories={categories}
                          availableTargetProducts={availableTargetProducts}
                          mergeSourceProduct={mergeSourceProduct}
                          isCorrectionSubmitting={isCorrectionSubmitting}
                          onStartMerge={setMergeSourceProduct}
                          onConfirmMerge={handleConfirmMerge}
                          onCancelMerge={() => setMergeSourceProduct(null)}
                          onReassignCategory={handleReassignCategory}
                          onReassignOfferCategory={handleReassignOfferCategory}
                          onReassignOfferToProduct={
                            handleReassignOfferToProduct
                          }
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="offers-grid">
                {groups.map((group) => (
                  <ProductOfferCard
                    key={group.productId}
                    group={group}
                    onAddOfferToShoppingList={handleAddOfferToShoppingList}
                    shoppingListQuantitiesByOfferId={
                      shoppingListQuantitiesByOfferId
                    }
                    addingOfferId={addingOfferId}
                    onOpenHistory={(productId, productName) =>
                      setHistoryTarget({ productId, productName })
                    }
                    categories={categories}
                    availableTargetProducts={availableTargetProducts}
                    mergeSourceProduct={mergeSourceProduct}
                    isCorrectionSubmitting={isCorrectionSubmitting}
                    onStartMerge={setMergeSourceProduct}
                    onConfirmMerge={handleConfirmMerge}
                    onCancelMerge={() => setMergeSourceProduct(null)}
                    onReassignCategory={handleReassignCategory}
                    onReassignOfferCategory={handleReassignOfferCategory}
                    onReassignOfferToProduct={handleReassignOfferToProduct}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {historyTarget ? (
        <ProductHistoryModal
          productId={historyTarget.productId}
          productName={historyTarget.productName}
          fetcher={fetcher}
          onClose={() => setHistoryTarget(null)}
        />
      ) : null}
    </div>
  );
}
