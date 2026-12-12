import {
  type QueryClient,
  QueryClientProvider,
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
  CategoryDto,
  ChainDto,
  ClearShoppingListScope,
  CreateWatchRequest,
  OfferDto,
  OfferSortMode,
  ProductOfferGroupDto,
  TripPlanPriorityMode,
  UpdateWatchRequest,
  WatchDto,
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
import { createAppQueryClient } from "./query-client.js";
import {
  useAliasRulesQuery,
  useDeleteAliasRuleMutation,
  useMergeProductsMutation,
  useReassignAliasRuleMutation,
} from "./queries/use-alias-rules-queries.js";
import {
  useOffersQuery,
  useProductsQuery,
} from "./queries/use-offers-and-products-queries.js";
import {
  EMPTY_SHOPPING_LIST,
  useAddFreeTextEntryMutation,
  useAddOfferToShoppingListMutation,
  useClearShoppingListMutation,
  useDeleteShoppingListEntryMutation,
  useShoppingListQuery,
  useUpdateShoppingListEntryMutation,
} from "./queries/use-shopping-list-queries.js";
import {
  useCategoriesQuery,
  useChainsQuery,
  useSettingsQuery,
  useSyncMutation,
  useSyncStatusQuery,
  useUpdateSettingsMutation,
} from "./queries/use-sync-and-reference-queries.js";
import { useTripPlanQuery } from "./queries/use-trip-plan-query.js";
import {
  EMPTY_WATCH_MATCHES,
  useConvertWatchMatchToShoppingListMutation,
  useCreateWatchMutation,
  useDeleteWatchMutation,
  useMarkAllWatchMatchesSeenMutation,
  useMarkWatchMatchSeenMutation,
  useUpdateWatchMutation,
  useWatchesQuery,
  useWatchMatchesQuery,
} from "./queries/use-watches-queries.js";

export interface AppProps {
  fetchImpl?: typeof fetch;
  queryClient?: QueryClient;
}

type AppViewTab = "offers" | "watch-matches" | "shopping-list" | "trip-plan";

const EMPTY_CHAINS: ChainDto[] = [];
const EMPTY_CATEGORIES: CategoryDto[] = [];
const EMPTY_GROUPS: ProductOfferGroupDto[] = [];

const defaultFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

function extractErrorMessage(
  error: unknown,
  fallback: string,
): string {
  return error instanceof Error ? error.message : fallback;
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

  const [activeChainIds, setActiveChainIds] = useState<string[] | null>(null);
  const [activeWindow, setActiveWindow] = useState<ViewWindow>("current");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortMode, setSortMode] = useState<OfferSortMode>("category");
  const [goodOffersOnly, setGoodOffersOnly] = useState<boolean>(false);
  const [includeNonFood, setIncludeNonFood] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<AppViewTab>("offers");
  const [tripPlanEligibleChainIds, setTripPlanEligibleChainIds] = useState<
    string[] | null
  >(null);
  const [tripPlanMaxChains, setTripPlanMaxChains] = useState<number>(2);
  const [tripPlanPriorityMode, setTripPlanPriorityMode] =
    useState<TripPlanPriorityMode>("max_coverage_then_lowest_total");

  const [isBootstrapped, setIsBootstrapped] = useState<boolean>(false);
  const [hasOpenedCorrectionControls, setHasOpenedCorrectionControls] =
    useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [historyTarget, setHistoryTarget] = useState<{
    productId: string;
    productName: string;
  } | null>(null);
  const [isAliasRulesOpen, setIsAliasRulesOpen] = useState<boolean>(false);
  const [mergeSourceProduct, setMergeSourceProduct] = useState<{
    productId: string;
    productName: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasInitializedSettingsRef = useRef(false);
  const hasAutoCheckedRef = useRef(false);

  // Reference & sync status queries (run immediately on mount)
  const syncStatusQuery = useSyncStatusQuery(fetcher);
  const chainsQuery = useChainsQuery(fetcher);
  const categoriesQuery = useCategoriesQuery(fetcher);
  const settingsQuery = useSettingsQuery(fetcher);

  const syncMutation = useSyncMutation(fetcher);
  const saveSettingsMutation = useUpdateSettingsMutation(fetcher);
  const saveTripPlanDefaultsMutation = useUpdateSettingsMutation(fetcher);
  const runAutoSync = syncMutation.mutateAsync;

  const chains = chainsQuery.data ?? EMPTY_CHAINS;
  const categories = categoriesQuery.data ?? EMPTY_CATEGORIES;
  const settingsData = settingsQuery.data ?? null;

  const defaultChainIds = useMemo(
    () => settingsData?.defaultChainIds ?? chains.map((c) => c.id),
    [settingsData, chains],
  );
  const defaultIncludeNonFood = settingsData?.includeNonFood ?? false;
  const defaultTripPlanPriorityMode: TripPlanPriorityMode =
    settingsData?.tripPlanPriorityMode ?? "max_coverage_then_lowest_total";
  const defaultTripPlanMaxChains = settingsData?.tripPlanMaxChains ?? 2;

  const isReferenceReady =
    !syncStatusQuery.isPending &&
    !chainsQuery.isPending &&
    !categoriesQuery.isPending &&
    !settingsQuery.isPending;

  // Bootstrap initial filter state from settings/chains and run auto-sync if stale
  useEffect(() => {
    if (isBootstrapped || !isReferenceReady || syncStatusQuery.isError) {
      return;
    }

    let cancelled = false;

    async function finalizeBootstrap() {
      if (!hasInitializedSettingsRef.current) {
        hasInitializedSettingsRef.current = true;
        const initialChainIds = settingsData
          ? settingsData.defaultChainIds
          : chains.length > 0
            ? chains.map((c) => c.id)
            : null;
        const initialIncludeNonFood = settingsData?.includeNonFood ?? false;
        const initialPriorityMode: TripPlanPriorityMode =
          settingsData?.tripPlanPriorityMode ?? "max_coverage_then_lowest_total";
        const initialMaxChains = settingsData?.tripPlanMaxChains ?? 2;

        setActiveChainIds(initialChainIds);
        setIncludeNonFood(initialIncludeNonFood);
        setTripPlanEligibleChainIds(initialChainIds);
        setTripPlanPriorityMode(initialPriorityMode);
        setTripPlanMaxChains(initialMaxChains);
      }

      if (!hasAutoCheckedRef.current) {
        hasAutoCheckedRef.current = true;
        if (syncStatusQuery.data?.isStale) {
          try {
            await runAutoSync("auto");
          } catch (err) {
            if (!cancelled) {
              setErrorMessage(
                extractErrorMessage(
                  err,
                  "Der opstod en fejl under opdatering af tilbud.",
                ),
              );
            }
          }
        }
      }

      if (!cancelled) {
        setIsBootstrapped(true);
      }
    }

    void finalizeBootstrap();

    return () => {
      cancelled = true;
    };
  }, [
    chains,
    isBootstrapped,
    isReferenceReady,
    runAutoSync,
    settingsData,
    syncStatusQuery.data?.isStale,
    syncStatusQuery.isError,
  ]);

  // Domain server-state queries (enabled after bootstrap)
  const offersQuery = useOffersQuery(
    fetcher,
    {
      window: activeWindow,
      chainIds: activeChainIds,
      includeNonFood,
    },
    isBootstrapped,
  );

  const productsQuery = useProductsQuery(
    fetcher,
    isBootstrapped &&
      (activeTab === "watch-matches" || hasOpenedCorrectionControls),
  );

  const shoppingListQuery = useShoppingListQuery(
    fetcher,
    { chainIds: activeChainIds, includeNonFood },
    isBootstrapped,
  );

  const watchesQuery = useWatchesQuery(fetcher, isBootstrapped);
  const watchMatchesQuery = useWatchMatchesQuery(fetcher, isBootstrapped);
  const aliasRulesQuery = useAliasRulesQuery(
    fetcher,
    isBootstrapped && isAliasRulesOpen,
  );
  const tripPlanQuery = useTripPlanQuery(
    fetcher,
    {
      eligibleChainIds: tripPlanEligibleChainIds,
      maxChains: tripPlanMaxChains,
      priorityMode: tripPlanPriorityMode,
      includeNonFood,
    },
    isBootstrapped && activeTab === "trip-plan",
  );

  // Domain mutations
  const shoppingListContext = useMemo(
    () => ({ chainIds: activeChainIds, includeNonFood }),
    [activeChainIds, includeNonFood],
  );
  const addOfferMutation = useAddOfferToShoppingListMutation(
    fetcher,
    shoppingListContext,
  );
  const addFreeTextMutation = useAddFreeTextEntryMutation(fetcher);
  const updateShoppingListMutation = useUpdateShoppingListEntryMutation(
    fetcher,
    shoppingListContext,
  );
  const deleteShoppingListMutation =
    useDeleteShoppingListEntryMutation(fetcher);
  const clearShoppingListMutation = useClearShoppingListMutation(fetcher);

  const createWatchMutation = useCreateWatchMutation(fetcher);
  const updateWatchMutation = useUpdateWatchMutation(fetcher);
  const deleteWatchMutation = useDeleteWatchMutation(fetcher);
  const markWatchMatchSeenMutation = useMarkWatchMatchSeenMutation(fetcher);
  const markAllWatchMatchesSeenMutation =
    useMarkAllWatchMatchesSeenMutation(fetcher);
  const convertWatchMatchMutation = useConvertWatchMatchToShoppingListMutation(
    fetcher,
    shoppingListContext,
  );

  const mergeProductsMutation = useMergeProductsMutation(fetcher);
  const reassignAliasRuleMutation = useReassignAliasRuleMutation(fetcher);
  const deleteAliasRuleMutation = useDeleteAliasRuleMutation(fetcher);

  const rawGroups = offersQuery.data ?? EMPTY_GROUPS;
  const allProducts = productsQuery.data ?? [];
  const shoppingList = shoppingListQuery.data ?? EMPTY_SHOPPING_LIST;
  const watches = watchesQuery.data ?? [];
  const watchMatches = watchMatchesQuery.data ?? EMPTY_WATCH_MATCHES;
  const aliasRules = aliasRulesQuery.data ?? [];
  const syncStatus = syncStatusQuery.data ?? null;
  const tripPlan = tripPlanQuery.data ?? null;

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

  const handleManualRefresh = async () => {
    setErrorMessage(null);
    try {
      await syncMutation.mutateAsync("manual");
    } catch (err) {
      setErrorMessage(
        extractErrorMessage(
          err,
          "Der opstod en fejl under opdatering af tilbud.",
        ),
      );
    }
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
    setErrorMessage(null);
    try {
      await saveTripPlanDefaultsMutation.mutateAsync({
        tripPlanPriorityMode,
        tripPlanMaxChains,
      });
    } catch (err) {
      setErrorMessage(
        extractErrorMessage(
          err,
          "Kunne ikke gemme standarder for indkøbsplan.",
        ),
      );
    }
  };

  const handleSaveSettings = async (next: {
    defaultChainIds: string[];
    includeNonFood: boolean;
    tripPlanPriorityMode: TripPlanPriorityMode;
    tripPlanMaxChains: number;
  }) => {
    setErrorMessage(null);
    try {
      const saved = await saveSettingsMutation.mutateAsync(next);
      setActiveChainIds(saved.defaultChainIds);
      setIncludeNonFood(saved.includeNonFood);
      setTripPlanEligibleChainIds(saved.defaultChainIds);
      setTripPlanPriorityMode(saved.tripPlanPriorityMode);
      setTripPlanMaxChains(saved.tripPlanMaxChains);
      setIsSettingsOpen(false);
    } catch (err) {
      setErrorMessage(
        extractErrorMessage(err, "Kunne ikke gemme indstillinger."),
      );
    }
  };

  const handleAddOfferToShoppingList = useCallback(
    async (offer: OfferDto) => {
      setErrorMessage(null);
      try {
        await addOfferMutation.mutateAsync(offer);
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(
            err,
            "Kunne ikke tilføje tilbud til indkøbsliste.",
          ),
        );
      }
    },
    [addOfferMutation],
  );

  const handleAddFreeTextEntry = useCallback(
    async (label: string) => {
      setErrorMessage(null);
      try {
        await addFreeTextMutation.mutateAsync(label);
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(
            err,
            "Kunne ikke tilføje vare til indkøbsliste.",
          ),
        );
      }
    },
    [addFreeTextMutation],
  );

  const handleUpdateShoppingListQuantity = useCallback(
    async (id: number, quantity: number) => {
      setErrorMessage(null);
      try {
        await updateShoppingListMutation.mutateAsync({
          id,
          patch: { quantity },
        });
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(
            err,
            "Kunne ikke opdatere antal på indkøbsliste.",
          ),
        );
      }
    },
    [updateShoppingListMutation],
  );

  const handleToggleShoppingListChecked = useCallback(
    async (id: number, checked: boolean) => {
      setErrorMessage(null);
      try {
        await updateShoppingListMutation.mutateAsync({
          id,
          patch: { checked },
        });
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(err, "Kunne ikke opdatere indkøbsliste."),
        );
      }
    },
    [updateShoppingListMutation],
  );

  const handleDeleteShoppingListEntry = useCallback(
    async (id: number) => {
      setErrorMessage(null);
      try {
        await deleteShoppingListMutation.mutateAsync(id);
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(
            err,
            "Kunne ikke fjerne vare fra indkøbsliste.",
          ),
        );
      }
    },
    [deleteShoppingListMutation],
  );

  const handleClearShoppingList = useCallback(
    async (scope: ClearShoppingListScope) => {
      setErrorMessage(null);
      try {
        await clearShoppingListMutation.mutateAsync(scope);
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(err, "Kunne ikke rydde indkøbsliste."),
        );
      }
    },
    [clearShoppingListMutation],
  );

  const handleCreateWatch = useCallback(
    async (payload: CreateWatchRequest): Promise<boolean> => {
      setErrorMessage(null);
      try {
        await createWatchMutation.mutateAsync(payload);
        return true;
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(err, "Kunne ikke oprette overvågning."),
        );
        return false;
      }
    },
    [createWatchMutation],
  );

  const handleUpdateWatch = useCallback(
    async (id: number, payload: UpdateWatchRequest): Promise<boolean> => {
      setErrorMessage(null);
      try {
        await updateWatchMutation.mutateAsync({ id, payload });
        return true;
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(err, "Kunne ikke opdatere overvågning."),
        );
        return false;
      }
    },
    [updateWatchMutation],
  );

  const handleToggleWatchActive = useCallback(
    (watch: WatchDto) => {
      void handleUpdateWatch(watch.id, { isActive: !watch.isActive });
    },
    [handleUpdateWatch],
  );

  const handleDeleteWatch = useCallback(
    async (id: number) => {
      setErrorMessage(null);
      try {
        await deleteWatchMutation.mutateAsync(id);
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(err, "Kunne ikke slette overvågning."),
        );
      }
    },
    [deleteWatchMutation],
  );

  const handleMarkWatchMatchSeen = useCallback(
    async (matchId: number) => {
      setErrorMessage(null);
      try {
        await markWatchMatchSeenMutation.mutateAsync(matchId);
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(err, "Kunne ikke markere fund som set."),
        );
      }
    },
    [markWatchMatchSeenMutation],
  );

  const handleMarkAllWatchMatchesSeen = useCallback(async () => {
    setErrorMessage(null);
    try {
      await markAllWatchMatchesSeenMutation.mutateAsync();
    } catch (err) {
      setErrorMessage(
        extractErrorMessage(err, "Kunne ikke markere alle fund som set."),
      );
    }
  }, [markAllWatchMatchesSeenMutation]);

  const handleAddWatchMatchToShoppingList = useCallback(
    async (matchId: number) => {
      setErrorMessage(null);
      try {
        await convertWatchMatchMutation.mutateAsync(matchId);
      } catch (err) {
        setErrorMessage(
          extractErrorMessage(
            err,
            "Kunne ikke tilføje fund til indkøbsliste.",
          ),
        );
      }
    },
    [convertWatchMatchMutation],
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

  const handleToggleAliasRules = () => {
    setIsAliasRulesOpen((prev) => !prev);
  };

  const handleConfirmMerge = async (targetProductId: string) => {
    if (!mergeSourceProduct) {
      return;
    }
    setErrorMessage(null);
    try {
      await mergeProductsMutation.mutateAsync({
        sourceProductId: mergeSourceProduct.productId,
        targetProductId,
      });
      setMergeSourceProduct(null);
    } catch (err) {
      setErrorMessage(
        extractErrorMessage(err, "Kunne ikke sammensmelte produkter."),
      );
    }
  };

  const handleReassignCategory = async (
    productId: string,
    targetCategoryId: string,
  ) => {
    setErrorMessage(null);
    try {
      await reassignAliasRuleMutation.mutateAsync({
        productId,
        targetCategoryId,
      });
    } catch (err) {
      setErrorMessage(extractErrorMessage(err, "Kunne ikke skifte kategori."));
    }
  };

  const handleReassignOfferCategory = async (
    offerId: string,
    targetCategoryId: string,
  ) => {
    setErrorMessage(null);
    try {
      await reassignAliasRuleMutation.mutateAsync({
        offerId,
        targetCategoryId,
      });
    } catch (err) {
      setErrorMessage(extractErrorMessage(err, "Kunne ikke skifte kategori."));
    }
  };

  const handleReassignOfferToProduct = async (
    offerId: string,
    targetProductId: string,
  ) => {
    setErrorMessage(null);
    try {
      await reassignAliasRuleMutation.mutateAsync({
        offerId,
        targetProductId,
      });
    } catch (err) {
      setErrorMessage(extractErrorMessage(err, "Kunne ikke flytte tilbud."));
    }
  };

  const handleDeleteAliasRule = async (ruleId: number) => {
    setErrorMessage(null);
    try {
      await deleteAliasRuleMutation.mutateAsync(ruleId);
    } catch (err) {
      setErrorMessage(extractErrorMessage(err, "Kunne ikke slette aliasregel."));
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

  const handleOpenCorrectionControls = useCallback(() => {
    setHasOpenedCorrectionControls(true);
  }, []);

  const headingLabel =
    activeWindow === "upcoming"
      ? `Kommende tilbud (${groups.length})`
      : `Aktuelle tilbud (${groups.length})`;

  const isBootstrapping = !isBootstrapped && !syncStatusQuery.isError;
  const isLoading = isBootstrapping || offersQuery.isPending;
  const isSyncing = syncMutation.isPending;
  const isSavingSettings = saveSettingsMutation.isPending;
  const isSavingTripPlanDefaults = saveTripPlanDefaultsMutation.isPending;
  const addingOfferId = addOfferMutation.isPending
    ? (addOfferMutation.variables?.id ?? null)
    : null;
  const isUpdatingShoppingList =
    addFreeTextMutation.isPending ||
    updateShoppingListMutation.isPending ||
    deleteShoppingListMutation.isPending ||
    clearShoppingListMutation.isPending;
  const isUpdatingWatches =
    createWatchMutation.isPending ||
    updateWatchMutation.isPending ||
    deleteWatchMutation.isPending ||
    markWatchMatchSeenMutation.isPending ||
    markAllWatchMatchesSeenMutation.isPending;
  const convertingMatchId = convertWatchMatchMutation.isPending
    ? (convertWatchMatchMutation.variables ?? null)
    : null;
  const isLoadingAliasRules = aliasRulesQuery.isPending;
  const deletingRuleId = deleteAliasRuleMutation.isPending
    ? (deleteAliasRuleMutation.variables ?? null)
    : null;
  const isCorrectionSubmitting =
    mergeProductsMutation.isPending || reassignAliasRuleMutation.isPending;
  const isLoadingTripPlan = tripPlanQuery.isFetching;

  const queryError =
    syncStatusQuery.error ??
    offersQuery.error ??
    tripPlanQuery.error ??
    (isAliasRulesOpen ? aliasRulesQuery.error : null);

  const displayedError =
    errorMessage ??
    (queryError
      ? extractErrorMessage(queryError, "Kunne ikke indlæse tilbud.")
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
            onClick={() => void handleManualRefresh()}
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
            onRefreshPlan={() => void tripPlanQuery.refetch()}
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
                          onOpenCorrectionControls={
                            handleOpenCorrectionControls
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
                    onOpenCorrectionControls={handleOpenCorrectionControls}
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
