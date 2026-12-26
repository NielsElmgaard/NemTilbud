import {
  type QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  CategoryDto,
  ChainDto,
  ClearShoppingListScope,
  CreateWatchRequest,
  ItemTypeDto,
  OfferDto,
  ProductOfferGroupDto,
  ShoppingListEntryDto,
  ShoppingListUndoSnapshot,
  TripPlanOptionDto,
  TripPlanPriorityMode,
  UpdateWatchRequest,
  WatchDto,
} from "../shared/types.js";
import { offerProductQuantityKey } from "./format.js";
import { LoginView } from "./components/LoginView.js";
import {
  OffersView,
  type OffersViewFilterState,
} from "./components/OffersView.js";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal.js";
import { ShoppingListEditSheet } from "./components/ShoppingListEditSheet.js";
import { ShoppingListView } from "./components/ShoppingListView.js";
import { TripPlanView } from "./components/TripPlanView.js";
import {
  WatchesPanel,
  type WatchProductOption,
} from "./components/WatchesPanel.js";
import { WatchMatchesView } from "./components/WatchMatchesView.js";
import { buildMergedProductOptions } from "./product-options.js";
import {
  authSessionQueryKey,
  createAppQueryClient,
} from "./query-client.js";
import { isUnauthorizedError } from "./queries/api-client.js";
import {
  useAuthSessionQuery,
  useLoginMutation,
  useLogoutMutation,
} from "./queries/use-auth-queries.js";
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
  useApplyTripPlanMutation,
  useClearShoppingListMutation,
  useDeleteShoppingListEntryMutation,
  useRestoreShoppingListSnapshotMutation,
  useShoppingListQuery,
  useUpdateShoppingListEntryMutation,
} from "./queries/use-shopping-list-queries.js";
import {
  invalidateSyncDependentQueries,
  useCategoriesQuery,
  useChainsQuery,
  useItemTypesQuery,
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
import {
  type AppViewTab,
  readOfferUrlState,
  syncOfferUrlState,
} from "./url-state.js";

export interface AppProps {
  fetchImpl?: typeof fetch;
  queryClient?: QueryClient;
  syncPollIntervalMs?: number;
}

const EMPTY_CHAINS: ChainDto[] = [];
const EMPTY_CATEGORIES: CategoryDto[] = [];
const EMPTY_ITEM_TYPES: ItemTypeDto[] = [];
const EMPTY_GROUPS: ProductOfferGroupDto[] = [];

const defaultFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

function extractErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function App({
  fetchImpl,
  queryClient,
  syncPollIntervalMs,
}: AppProps) {
  const [internalQueryClient] = useState(
    () => queryClient ?? createAppQueryClient(),
  );

  return (
    <QueryClientProvider client={internalQueryClient}>
      <AppContent
        fetchImpl={fetchImpl}
        syncPollIntervalMs={syncPollIntervalMs}
      />
    </QueryClientProvider>
  );
}

function AppContent({
  fetchImpl,
  syncPollIntervalMs,
}: {
  fetchImpl?: typeof fetch;
  syncPollIntervalMs?: number;
}) {
  const fetcher = fetchImpl ?? defaultFetch;
  const queryClient = useQueryClient();

  const [initialUrlState] = useState(readOfferUrlState);
  const [activeChainIds, setActiveChainIds] = useState<string[] | null>(null);
  const [includeNonFood, setIncludeNonFood] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<AppViewTab>(initialUrlState.tab);
  const [watchesSubTab, setWatchesSubTab] = useState<"matches" | "watches">(
    "matches",
  );
  const [tripPlanEligibleChainIds, setTripPlanEligibleChainIds] = useState<
    string[] | null
  >(null);
  const [tripPlanMaxChains, setTripPlanMaxChains] = useState<number>(2);
  const [tripPlanPriorityMode, setTripPlanPriorityMode] =
    useState<TripPlanPriorityMode>("max_coverage_then_lowest_total");

  const [forcedUnauthenticated, setForcedUnauthenticated] =
    useState<boolean>(false);
  const [loginErrorMessage, setLoginErrorMessage] = useState<string | null>(
    null,
  );
  const [isBootstrapped, setIsBootstrapped] = useState<boolean>(false);
  const [hasOpenedCorrectionControls, setHasOpenedCorrectionControls] =
    useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("defaults");
  const [editingShoppingListEntry, setEditingShoppingListEntry] =
    useState<ShoppingListEntryDto | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [tripPlanUndoBanner, setTripPlanUndoBanner] = useState<{
    updatedCount: number;
    mergedCount: number;
    skippedCount: number;
    undoSnapshot: ShoppingListUndoSnapshot;
  } | null>(null);

  const hasInitializedSettingsRef = useRef(false);
  const hasAutoCheckedRef = useRef(false);
  const offersFilterStateRef = useRef<OffersViewFilterState>({
    window: initialUrlState.window,
    selectedCategoryId: initialUrlState.categoryId,
    searchQuery: initialUrlState.q,
    sortMode: initialUrlState.sort,
    goodOffersOnly: initialUrlState.goodOffersOnly,
  });

  useEffect(() => {
    syncOfferUrlState({
      tab: activeTab,
      window: offersFilterStateRef.current.window,
      q: offersFilterStateRef.current.searchQuery,
      categoryId: offersFilterStateRef.current.selectedCategoryId,
      goodOffersOnly: offersFilterStateRef.current.goodOffersOnly,
      sort: offersFilterStateRef.current.sortMode,
    });
  }, [activeTab]);

  useEffect(() => {
    const unsubQuery = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.action.type === "error" &&
        isUnauthorizedError(event.action.error)
      ) {
        setForcedUnauthenticated(true);
      }
    });
    const unsubMutation = queryClient.getMutationCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.action.type === "error" &&
        isUnauthorizedError(event.action.error)
      ) {
        setForcedUnauthenticated(true);
      }
    });
    return () => {
      unsubQuery();
      unsubMutation();
    };
  }, [queryClient]);

  const authSessionQuery = useAuthSessionQuery(fetcher);
  const loginMutation = useLoginMutation(fetcher);
  const logoutMutation = useLogoutMutation(fetcher);

  const isAuthSessionChecking = authSessionQuery.isPending;
  const isAuthSessionError = authSessionQuery.isError;
  const authEnabled = authSessionQuery.data?.authEnabled ?? false;
  const isAuthenticated =
    !isAuthSessionChecking &&
    !isAuthSessionError &&
    !forcedUnauthenticated &&
    authSessionQuery.data?.authenticated === true;

  // Reference & sync status queries (run once authenticated)
  const syncStatusQuery = useSyncStatusQuery(
    fetcher,
    isAuthenticated,
    syncPollIntervalMs,
  );
  const chainsQuery = useChainsQuery(fetcher, isAuthenticated);
  const categoriesQuery = useCategoriesQuery(fetcher, isAuthenticated);
  const settingsQuery = useSettingsQuery(fetcher, isAuthenticated);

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
    if (
      !isAuthenticated ||
      isBootstrapped ||
      !isReferenceReady ||
      syncStatusQuery.isError
    ) {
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
        if (
          (syncStatusQuery.data?.autoSyncOnStale ?? true) &&
          syncStatusQuery.data?.isStale &&
          !syncStatusQuery.data?.isRunning
        ) {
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
    syncStatusQuery.data?.autoSyncOnStale,
    syncStatusQuery.data?.isRunning,
    syncStatusQuery.data?.isStale,
    syncStatusQuery.isError,
  ]);

  // Domain server-state queries (enabled after bootstrap)
  const watchFallbackOffersQuery = useOffersQuery(
    fetcher,
    {
      window: "current",
      chainIds: activeChainIds,
      includeNonFood,
    },
    isBootstrapped && activeTab === "watch-matches",
  );

  const productsQuery = useProductsQuery(
    fetcher,
    isBootstrapped &&
      (activeTab === "watch-matches" || hasOpenedCorrectionControls),
  );

  const itemTypesQuery = useItemTypesQuery(
    fetcher,
    isBootstrapped && activeTab === "watch-matches",
  );
  const itemTypes = itemTypesQuery.data ?? EMPTY_ITEM_TYPES;

  const shoppingListQuery = useShoppingListQuery(
    fetcher,
    { chainIds: activeChainIds, includeNonFood },
    isBootstrapped,
  );

  const watchesQuery = useWatchesQuery(fetcher, isBootstrapped);
  const watchMatchesQuery = useWatchMatchesQuery(fetcher, isBootstrapped);
  const aliasRulesQuery = useAliasRulesQuery(
    fetcher,
    isBootstrapped && isSettingsOpen && settingsTab === "alias-rules",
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
  const applyTripPlanMutation = useApplyTripPlanMutation(
    fetcher,
    shoppingListContext,
  );
  const restoreShoppingListSnapshotMutation =
    useRestoreShoppingListSnapshotMutation(fetcher, shoppingListContext);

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

  const runAddOffer = addOfferMutation.mutateAsync;
  const runAddFreeText = addFreeTextMutation.mutateAsync;
  const runUpdateShoppingList = updateShoppingListMutation.mutateAsync;
  const runDeleteShoppingList = deleteShoppingListMutation.mutateAsync;
  const runClearShoppingList = clearShoppingListMutation.mutateAsync;
  const runApplyTripPlan = applyTripPlanMutation.mutateAsync;
  const runRestoreShoppingListSnapshot =
    restoreShoppingListSnapshotMutation.mutateAsync;
  const runCreateWatch = createWatchMutation.mutateAsync;
  const runUpdateWatch = updateWatchMutation.mutateAsync;
  const runDeleteWatch = deleteWatchMutation.mutateAsync;
  const runMarkWatchMatchSeen = markWatchMatchSeenMutation.mutateAsync;
  const runMarkAllWatchMatchesSeen =
    markAllWatchMatchesSeenMutation.mutateAsync;
  const runConvertWatchMatch = convertWatchMatchMutation.mutateAsync;
  const runMergeProducts = mergeProductsMutation.mutateAsync;
  const runReassignAliasRule = reassignAliasRuleMutation.mutateAsync;
  const runDeleteAliasRule = deleteAliasRuleMutation.mutateAsync;

  const watchFallbackGroups = watchFallbackOffersQuery.data ?? EMPTY_GROUPS;
  const allProducts = productsQuery.data ?? [];
  const shoppingList = shoppingListQuery.data ?? EMPTY_SHOPPING_LIST;
  const watches = watchesQuery.data ?? [];
  const watchMatches = watchMatchesQuery.data ?? EMPTY_WATCH_MATCHES;
  const aliasRules = aliasRulesQuery.data ?? [];
  const syncStatus = syncStatusQuery.data ?? null;
  const tripPlan = tripPlanQuery.data ?? null;

  const runWithErrorBanner = useCallback(
    async (
      action: () => Promise<void>,
      fallbackMessage: string,
    ): Promise<boolean> => {
      setErrorMessage(null);
      try {
        await action();
        return true;
      } catch (err) {
        setErrorMessage(extractErrorMessage(err, fallbackMessage));
        return false;
      }
    },
    [],
  );

  const handleManualRefresh = async () => {
    await runWithErrorBanner(async () => {
      await syncMutation.mutateAsync("manual");
    }, "Der opstod en fejl under opdatering af tilbud.");
  };

  const handleToggleChain = useCallback(
    (chainId: string) => {
      setActiveChainIds((prev) => {
        const current = prev ?? chains.map((c) => c.id);
        return current.includes(chainId)
          ? current.filter((id) => id !== chainId)
          : [...current, chainId];
      });
    },
    [chains],
  );

  const handleResetChains = useCallback(() => {
    setActiveChainIds([...defaultChainIds]);
  }, [defaultChainIds]);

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
    await runWithErrorBanner(async () => {
      await saveTripPlanDefaultsMutation.mutateAsync({
        tripPlanPriorityMode,
        tripPlanMaxChains,
      });
    }, "Kunne ikke gemme standarder for indkøbsplan.");
  };

  const handleSaveSettings = async (next: {
    defaultChainIds: string[];
    includeNonFood: boolean;
    tripPlanPriorityMode: TripPlanPriorityMode;
    tripPlanMaxChains: number;
  }) => {
    await runWithErrorBanner(async () => {
      const saved = await saveSettingsMutation.mutateAsync(next);
      setActiveChainIds(saved.defaultChainIds);
      setIncludeNonFood(saved.includeNonFood);
      setTripPlanEligibleChainIds(saved.defaultChainIds);
      setTripPlanPriorityMode(saved.tripPlanPriorityMode);
      setTripPlanMaxChains(saved.tripPlanMaxChains);
      setIsSettingsOpen(false);
    }, "Kunne ikke gemme indstillinger.");
  };

  const clearTripPlanUndoBanner = useCallback(() => {
    setTripPlanUndoBanner(null);
  }, []);

  const handleAddOfferToShoppingList = useCallback(
    async (offer: OfferDto, productId?: string) => {
      await runWithErrorBanner(async () => {
        await runAddOffer({ offer, productId });
        clearTripPlanUndoBanner();
      }, "Kunne ikke tilføje tilbud til indkøbsliste.");
    },
    [clearTripPlanUndoBanner, runAddOffer, runWithErrorBanner],
  );

  const handleAddFreeTextEntry = useCallback(
    async (label: string) => {
      await runWithErrorBanner(async () => {
        await runAddFreeText(label);
        clearTripPlanUndoBanner();
      }, "Kunne ikke tilføje vare til indkøbsliste.");
    },
    [clearTripPlanUndoBanner, runAddFreeText, runWithErrorBanner],
  );

  const handleUpdateShoppingListQuantity = useCallback(
    async (id: number, quantity: number) => {
      await runWithErrorBanner(async () => {
        await runUpdateShoppingList({
          id,
          patch: { quantity },
        });
        clearTripPlanUndoBanner();
      }, "Kunne ikke opdatere antal på indkøbsliste.");
    },
    [clearTripPlanUndoBanner, runUpdateShoppingList, runWithErrorBanner],
  );

  const handleToggleShoppingListChecked = useCallback(
    async (id: number, checked: boolean) => {
      await runWithErrorBanner(async () => {
        await runUpdateShoppingList({
          id,
          patch: { checked },
        });
        clearTripPlanUndoBanner();
      }, "Kunne ikke opdatere indkøbsliste.");
    },
    [clearTripPlanUndoBanner, runUpdateShoppingList, runWithErrorBanner],
  );

  const handleSaveShoppingListLabel = useCallback(
    async (id: number, label: string) => {
      await runUpdateShoppingList({
        id,
        patch: { label },
      });
      clearTripPlanUndoBanner();
    },
    [clearTripPlanUndoBanner, runUpdateShoppingList],
  );

  const handleSelectShoppingListOffer = useCallback(
    async (
      id: number,
      selectedOfferId: string,
      productId?: string | null,
    ) => {
      await runUpdateShoppingList({
        id,
        patch: {
          selectedOfferId,
          ...(productId !== undefined ? { productId } : {}),
        },
      });
      clearTripPlanUndoBanner();
    },
    [clearTripPlanUndoBanner, runUpdateShoppingList],
  );

  const handleDeleteShoppingListEntry = useCallback(
    async (id: number) => {
      await runWithErrorBanner(async () => {
        await runDeleteShoppingList(id);
        clearTripPlanUndoBanner();
      }, "Kunne ikke fjerne vare fra indkøbsliste.");
    },
    [clearTripPlanUndoBanner, runDeleteShoppingList, runWithErrorBanner],
  );

  const handleClearShoppingList = useCallback(
    async (scope: ClearShoppingListScope) => {
      await runWithErrorBanner(async () => {
        await runClearShoppingList(scope);
        clearTripPlanUndoBanner();
      }, "Kunne ikke rydde indkøbsliste.");
    },
    [clearTripPlanUndoBanner, runClearShoppingList, runWithErrorBanner],
  );

  const handleApplyTripPlan = useCallback(
    async (option: TripPlanOptionDto) => {
      const assignments = option.chainGroups.flatMap((group) =>
        group.entries.map((entry) => ({
          shoppingListEntryId: entry.shoppingListEntryId,
          offerId: entry.assignedOffer.offerId,
        })),
      );
      await runWithErrorBanner(async () => {
        const result = await runApplyTripPlan(assignments);
        if (
          result.updatedCount > 0 ||
          result.mergedCount > 0 ||
          result.skippedCount > 0
        ) {
          setTripPlanUndoBanner({
            updatedCount: result.updatedCount,
            mergedCount: result.mergedCount,
            skippedCount: result.skippedCount,
            undoSnapshot: result.undoSnapshot,
          });
        } else {
          setTripPlanUndoBanner(null);
        }
        setActiveTab("shopping-list");
      }, "Kunne ikke anvende indkøbsplanen.");
    },
    [runApplyTripPlan, runWithErrorBanner],
  );

  const handleUndoTripPlan = useCallback(async () => {
    if (!tripPlanUndoBanner) {
      return;
    }
    const snapshot = tripPlanUndoBanner.undoSnapshot;
    await runWithErrorBanner(async () => {
      await runRestoreShoppingListSnapshot(snapshot);
      setTripPlanUndoBanner(null);
    }, "Kunne ikke fortryde anvendelsen af indkøbsplanen.");
  }, [runRestoreShoppingListSnapshot, runWithErrorBanner, tripPlanUndoBanner]);

  const handleCreateWatch = useCallback(
    (payload: CreateWatchRequest): Promise<boolean> =>
      runWithErrorBanner(async () => {
        await runCreateWatch(payload);
      }, "Kunne ikke oprette overvågning."),
    [runCreateWatch, runWithErrorBanner],
  );

  const handleUpdateWatch = useCallback(
    (id: number, payload: UpdateWatchRequest): Promise<boolean> =>
      runWithErrorBanner(async () => {
        await runUpdateWatch({ id, payload });
      }, "Kunne ikke opdatere overvågning."),
    [runUpdateWatch, runWithErrorBanner],
  );

  const handleToggleWatchActive = useCallback(
    (watch: WatchDto) => {
      void handleUpdateWatch(watch.id, { isActive: !watch.isActive });
    },
    [handleUpdateWatch],
  );

  const handleDeleteWatch = useCallback(
    async (id: number) => {
      await runWithErrorBanner(async () => {
        await runDeleteWatch(id);
      }, "Kunne ikke slette overvågning.");
    },
    [runDeleteWatch, runWithErrorBanner],
  );

  const handleMarkWatchMatchSeen = useCallback(
    async (matchId: number) => {
      await runWithErrorBanner(async () => {
        await runMarkWatchMatchSeen(matchId);
      }, "Kunne ikke markere fund som set.");
    },
    [runMarkWatchMatchSeen, runWithErrorBanner],
  );

  const handleMarkAllWatchMatchesSeen = useCallback(async () => {
    await runWithErrorBanner(async () => {
      await runMarkAllWatchMatchesSeen();
    }, "Kunne ikke markere alle fund som set.");
  }, [runMarkAllWatchMatchesSeen, runWithErrorBanner]);

  const handleAddWatchMatchToShoppingList = useCallback(
    async (matchId: number) => {
      await runWithErrorBanner(async () => {
        await runConvertWatchMatch(matchId);
        clearTripPlanUndoBanner();
      }, "Kunne ikke tilføje fund til indkøbsliste.");
    },
    [clearTripPlanUndoBanner, runConvertWatchMatch, runWithErrorBanner],
  );

  const shoppingListQuantitiesByOfferProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of shoppingList.entries) {
      if (
        entry.kind === "offer" &&
        !entry.checked &&
        entry.selectedOfferId &&
        entry.productId
      ) {
        const key = offerProductQuantityKey(
          entry.selectedOfferId,
          entry.productId,
        );
        map.set(key, (map.get(key) ?? 0) + entry.quantity);
      }
    }
    return map;
  }, [shoppingList.entries]);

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

  const handleConfirmMerge = useCallback(
    (sourceProductId: string, targetProductId: string): Promise<boolean> =>
      runWithErrorBanner(async () => {
        await runMergeProducts({
          sourceProductId,
          targetProductId,
        });
      }, "Kunne ikke sammensmelte produkter."),
    [runMergeProducts, runWithErrorBanner],
  );

  const handleReassignCategory = useCallback(
    async (productId: string, targetCategoryId: string) => {
      await runWithErrorBanner(async () => {
        await runReassignAliasRule({
          productId,
          targetCategoryId,
        });
      }, "Kunne ikke skifte kategori.");
    },
    [runReassignAliasRule, runWithErrorBanner],
  );

  const handleReassignOfferCategory = useCallback(
    async (offerId: string, targetCategoryId: string) => {
      await runWithErrorBanner(async () => {
        await runReassignAliasRule({
          offerId,
          targetCategoryId,
        });
      }, "Kunne ikke skifte kategori.");
    },
    [runReassignAliasRule, runWithErrorBanner],
  );

  const handleReassignOfferToProduct = useCallback(
    async (offerId: string, targetProductId: string) => {
      await runWithErrorBanner(async () => {
        await runReassignAliasRule({
          offerId,
          targetProductId,
        });
      }, "Kunne ikke flytte tilbud.");
    },
    [runReassignAliasRule, runWithErrorBanner],
  );

  const handleDeleteAliasRule = async (ruleId: number) => {
    await runWithErrorBanner(async () => {
      await runDeleteAliasRule(ruleId);
    }, "Kunne ikke slette aliasregel.");
  };

  const handleOpenCorrectionControls = useCallback(() => {
    setHasOpenedCorrectionControls(true);
  }, []);

  const watchProductOptions: WatchProductOption[] = useMemo(
    () => buildMergedProductOptions(allProducts, watchFallbackGroups),
    [allProducts, watchFallbackGroups],
  );

  const isBootstrapping = !isBootstrapped && !syncStatusQuery.isError;
  const isCloudSyncRunning = Boolean(syncStatus?.isRunning);
  const isSyncing = syncMutation.isPending || isCloudSyncRunning;
  const prevCloudSyncRunningRef = useRef(false);

  useEffect(() => {
    const wasRunning = prevCloudSyncRunningRef.current;
    prevCloudSyncRunningRef.current = isCloudSyncRunning;
    if (
      wasRunning &&
      !isCloudSyncRunning &&
      syncStatus?.latestRun?.status !== "failed"
    ) {
      void invalidateSyncDependentQueries(queryClient);
    }
  }, [isCloudSyncRunning, queryClient, syncStatus?.latestRun?.status]);
  const isSavingSettings = saveSettingsMutation.isPending;
  const isSavingTripPlanDefaults = saveTripPlanDefaultsMutation.isPending;
  const addingOfferId = addOfferMutation.isPending
    ? (addOfferMutation.variables?.offer.id ?? null)
    : null;
  const isUpdatingShoppingList =
    addFreeTextMutation.isPending ||
    updateShoppingListMutation.isPending ||
    deleteShoppingListMutation.isPending ||
    clearShoppingListMutation.isPending ||
    applyTripPlanMutation.isPending ||
    restoreShoppingListSnapshotMutation.isPending;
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
    tripPlanQuery.error ??
    (isSettingsOpen && settingsTab === "alias-rules"
      ? aliasRulesQuery.error
      : null);

  const displayedError =
    errorMessage ??
    (queryError
      ? extractErrorMessage(queryError, "Kunne ikke indlæse tilbud.")
      : null);

  const hasAnyChainSyncError = Boolean(
    syncStatus?.chains.some((chain) => chain.lastStatus === "error"),
  );

  const failingActiveChains = useMemo(() => {
    if (!syncStatus) {
      return [];
    }
    const activeSet = activeChainIds === null ? null : new Set(activeChainIds);
    return syncStatus.chains.filter(
      (chain) =>
        chain.lastStatus === "error" &&
        (activeSet === null || activeSet.has(chain.chainId)),
    );
  }, [syncStatus, activeChainIds]);

  const syncBannerMessage =
    failingActiveChains.length === 0
      ? null
      : failingActiveChains.length === 1
        ? `Kunne ikke hente tilbud fra ${failingActiveChains[0]!.chainName}.`
        : `Kunne ikke hente tilbud fra ${failingActiveChains.length} kæder.`;

  const resetClientSessionState = useCallback(
    (session: { authenticated: boolean; authEnabled: boolean }) => {
      setIsSettingsOpen(false);
      setForcedUnauthenticated(false);
      setErrorMessage(null);
      setTripPlanUndoBanner(null);
      setIsBootstrapped(false);
      hasInitializedSettingsRef.current = false;
      hasAutoCheckedRef.current = false;
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== "auth-session",
      });
      queryClient.setQueryData(authSessionQueryKey(), session);
    },
    [queryClient],
  );

  const handleLogin = useCallback(
    async (password: string) => {
      setLoginErrorMessage(null);
      try {
        const session = await loginMutation.mutateAsync(password);
        resetClientSessionState(session);
      } catch (err) {
        setLoginErrorMessage(extractErrorMessage(err, "Forkert adgangskode"));
      }
    },
    [loginMutation, resetClientSessionState],
  );

  const handleLogout = useCallback(async () => {
    await runWithErrorBanner(async () => {
      const session = await logoutMutation.mutateAsync();
      setLoginErrorMessage(null);
      resetClientSessionState(session);
    }, "Kunne ikke logge ud.");
  }, [logoutMutation, resetClientSessionState, runWithErrorBanner]);

  const syncRunFailureMessage =
    !isCloudSyncRunning && syncStatus?.latestRun?.status === "failed"
      ? syncStatus.latestRun.errorMessage
        ? `Opdatering af tilbud fejlede: ${syncStatus.latestRun.errorMessage}`
        : "Opdatering af tilbud fejlede."
      : null;

  const bannerMessage =
    displayedError ?? syncRunFailureMessage ?? syncBannerMessage;

  if (isAuthSessionChecking && !forcedUnauthenticated) {
    return (
      <div className="login-shell" role="status" aria-live="polite">
        <main className="login-card">
          <h1 className="login-title">NemTilbud</h1>
          <p className="login-subtitle">Kontrollerer adgang...</p>
        </main>
      </div>
    );
  }

  if (isAuthSessionError && !forcedUnauthenticated) {
    return (
      <div className="login-shell">
        <main className="login-card">
          <h1 className="login-title">NemTilbud</h1>
          <div className="login-form">
            <div role="alert" className="alert-banner">
              {extractErrorMessage(
                authSessionQuery.error,
                "Kunne ikke kontrollere login-status.",
              )}
            </div>
            <button
              type="button"
              className="refresh-button login-submit-button"
              onClick={() => void authSessionQuery.refetch()}
              disabled={authSessionQuery.isFetching}
            >
              {authSessionQuery.isFetching ? "Prøver igen..." : "Prøv igen"}
            </button>
          </div>
        </main>
      </div>
    );
  }

  const showLoginView = forcedUnauthenticated || !isAuthenticated;

  if (showLoginView) {
    return (
      <LoginView
        isSubmitting={loginMutation.isPending}
        errorMessage={loginErrorMessage}
        onLogin={handleLogin}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-bar">
          <h1 className="brand-title">NemTilbud</h1>

          <nav className="app-tabs" role="tablist" aria-label="Hovednavigation">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "offers"}
              className={`app-tab ${activeTab === "offers" ? "is-active" : ""}`}
              onClick={() => setActiveTab("offers")}
            >
              <svg
                className="app-tab-icon"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
                <line x1="7" y1="7" x2="7.01" y2="7" />
              </svg>
              <span>Tilbud</span>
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
              <svg
                className="app-tab-icon"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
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
              <svg
                className="app-tab-icon"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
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
              <svg
                className="app-tab-icon"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
                <line x1="9" y1="3" x2="9" y2="18" />
                <line x1="15" y1="6" x2="15" y2="21" />
              </svg>
              <span>Indkøbsplan</span>
            </button>
          </nav>

          <button
            type="button"
            className="header-settings-button"
            aria-label="Indstillinger"
            onClick={() => {
              if (isSettingsOpen) {
                setIsSettingsOpen(false);
              } else {
                setSettingsTab("defaults");
                setIsSettingsOpen(true);
              }
            }}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
            {hasAnyChainSyncError ? (
              <span className="settings-error-dot" aria-hidden="true" />
            ) : null}
          </button>
        </div>
      </header>

      {isSyncing ? (
        <div role="status" aria-live="polite" className="sync-running-banner">
          <span className="sync-spinner" aria-hidden="true" />
          <span>Opdaterer tilbud...</span>
        </div>
      ) : null}

      {bannerMessage && !isSyncing ? (
        <div role="alert" className="alert-banner alert-banner--compact">
          <span className="alert-banner-message">{bannerMessage}</span>
          <div className="alert-banner-actions">
            {syncStatus ? (
              <button
                type="button"
                className="alert-banner-action"
                onClick={() => {
                  setSettingsTab("sync-status");
                  setIsSettingsOpen(true);
                }}
              >
                Se status
              </button>
            ) : null}
            <button
              type="button"
              className="alert-banner-action alert-banner-action--primary"
              onClick={() => void handleManualRefresh()}
              disabled={isSyncing}
            >
              {isSyncing ? "Opdaterer..." : "Prøv igen"}
            </button>
          </div>
        </div>
      ) : null}

      {isSettingsOpen ? (
        <SettingsModal
          activeTab={settingsTab}
          onTabChange={setSettingsTab}
          chains={chains}
          defaultChainIds={defaultChainIds}
          defaultIncludeNonFood={defaultIncludeNonFood}
          defaultTripPlanPriorityMode={defaultTripPlanPriorityMode}
          defaultTripPlanMaxChains={defaultTripPlanMaxChains}
          isSaving={isSavingSettings}
          syncStatus={syncStatus}
          isSyncing={isSyncing}
          onManualRefresh={handleManualRefresh}
          aliasRules={aliasRules}
          isLoadingAliasRules={isLoadingAliasRules}
          deletingRuleId={deletingRuleId}
          onDeleteAliasRule={handleDeleteAliasRule}
          onSave={handleSaveSettings}
          authEnabled={authEnabled}
          isLoggingOut={logoutMutation.isPending}
          onLogout={handleLogout}
          onClose={() => setIsSettingsOpen(false)}
        />
      ) : null}

      <main>
        {activeTab === "watch-matches" ? (
          <div className="watches-tab-layout">
            <div
              className="sheet-tabs watches-subtabs"
              role="tablist"
              aria-label="Nye fund og overvågninger"
            >
              <button
                type="button"
                role="tab"
                aria-selected={watchesSubTab === "matches"}
                className={`sheet-tab ${
                  watchesSubTab === "matches" ? "is-active" : ""
                }`}
                onClick={() => setWatchesSubTab("matches")}
              >
                Nye fund ({watchMatches.unreadCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={watchesSubTab === "watches"}
                className={`sheet-tab ${
                  watchesSubTab === "watches" ? "is-active" : ""
                }`}
                onClick={() => setWatchesSubTab("watches")}
              >
                Overvågninger ({watches.length})
              </button>
            </div>

            {watchesSubTab === "matches" ? (
              <WatchMatchesView
                matches={watchMatches.matches}
                unreadCount={watchMatches.unreadCount}
                isBusy={isUpdatingWatches}
                convertingMatchId={convertingMatchId}
                shoppingListQuantitiesByOfferId={
                  shoppingListQuantitiesByOfferId
                }
                onMarkSeen={(matchId) => void handleMarkWatchMatchSeen(matchId)}
                onMarkAllSeen={() => void handleMarkAllWatchMatchesSeen()}
                onAddMatchToShoppingList={(matchId) =>
                  void handleAddWatchMatchToShoppingList(matchId)
                }
              />
            ) : (
              <WatchesPanel
                watches={watches}
                chains={chains}
                categories={categories}
                itemTypes={itemTypes}
                products={watchProductOptions}
                isBusy={isUpdatingWatches}
                onCreateWatch={handleCreateWatch}
                onUpdateWatch={handleUpdateWatch}
                onToggleWatchActive={handleToggleWatchActive}
                onDeleteWatch={(id) => void handleDeleteWatch(id)}
              />
            )}
          </div>
        ) : activeTab === "shopping-list" ? (
          <>
            {tripPlanUndoBanner ? (
              <div
                className="trip-plan-undo-banner"
                role="status"
                aria-live="polite"
              >
                <span className="trip-plan-undo-banner-text">
                  {tripPlanUndoBanner.updatedCount === 0
                    ? "Ingen varer blev opdateret efter indkøbsplanen"
                    : `Opdaterede ${tripPlanUndoBanner.updatedCount} ${
                        tripPlanUndoBanner.updatedCount === 1 ? "vare" : "varer"
                      } efter indkøbsplanen`}
                  {tripPlanUndoBanner.mergedCount > 0
                    ? ` · ${tripPlanUndoBanner.mergedCount} flettet`
                    : ""}
                  {tripPlanUndoBanner.skippedCount > 0
                    ? ` · ${tripPlanUndoBanner.skippedCount} sprunget over`
                    : ""}
                </span>
                <div className="trip-plan-undo-banner-actions">
                  {tripPlanUndoBanner.undoSnapshot.updatedEntries.length > 0 ||
                  tripPlanUndoBanner.undoSnapshot.deletedEntries.length > 0 ? (
                    <button
                      type="button"
                      className="secondary-button trip-plan-undo-button"
                      disabled={isUpdatingShoppingList}
                      onClick={() => void handleUndoTripPlan()}
                    >
                      Fortryd
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="secondary-button trip-plan-dismiss-button"
                    onClick={clearTripPlanUndoBanner}
                  >
                    Luk
                  </button>
                </div>
              </div>
            ) : null}
            <ShoppingListView
              entries={shoppingList.entries}
              summary={shoppingList.summary}
              chains={chains}
              isBusy={isUpdatingShoppingList}
              onAddFreeText={handleAddFreeTextEntry}
              onUpdateQuantity={handleUpdateShoppingListQuantity}
              onToggleChecked={handleToggleShoppingListChecked}
              onDeleteEntry={handleDeleteShoppingListEntry}
              onClearEntries={handleClearShoppingList}
              onEditEntry={setEditingShoppingListEntry}
            />
            {editingShoppingListEntry ? (
              <ShoppingListEditSheet
                key={editingShoppingListEntry.id}
                entry={editingShoppingListEntry}
                fetcher={fetcher}
                activeChainIds={activeChainIds}
                includeNonFood={includeNonFood}
                isBusy={isUpdatingShoppingList}
                onSaveLabel={handleSaveShoppingListLabel}
                onSelectOffer={handleSelectShoppingListOffer}
                onClose={() => setEditingShoppingListEntry(null)}
              />
            ) : null}
          </>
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
            isApplyingPlan={applyTripPlanMutation.isPending}
            onToggleEligibleChain={handleToggleTripPlanChain}
            onMaxChainsChange={setTripPlanMaxChains}
            onPriorityModeChange={setTripPlanPriorityMode}
            onRefreshPlan={() => void tripPlanQuery.refetch()}
            onSaveDefaults={handleSaveTripPlanDefaults}
            onApplyPlan={handleApplyTripPlan}
          />
        ) : (
          <OffersView
            fetcher={fetcher}
            isBootstrapped={isBootstrapped}
            isBootstrapping={isBootstrapping}
            chains={chains}
            categories={categories}
            defaultChainIds={defaultChainIds}
            activeChainIds={activeChainIds}
            defaultIncludeNonFood={defaultIncludeNonFood}
            includeNonFood={includeNonFood}
            allProducts={allProducts}
            shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
            shoppingListQuantitiesByOfferProduct={
              shoppingListQuantitiesByOfferProduct
            }
            addingOfferId={addingOfferId}
            isCorrectionSubmitting={isCorrectionSubmitting}
            hasGlobalError={Boolean(bannerMessage)}
            persistedStateRef={offersFilterStateRef}
            onToggleChain={handleToggleChain}
            onResetChains={handleResetChains}
            onIncludeNonFoodChange={setIncludeNonFood}
            onAddOfferToShoppingList={handleAddOfferToShoppingList}
            onConfirmMerge={handleConfirmMerge}
            onReassignCategory={handleReassignCategory}
            onReassignOfferCategory={handleReassignOfferCategory}
            onReassignOfferToProduct={handleReassignOfferToProduct}
            onOpenCorrectionControls={handleOpenCorrectionControls}
          />
        )}
      </main>
    </div>
  );
}
