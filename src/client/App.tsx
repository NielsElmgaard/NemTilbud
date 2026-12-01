import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  OfferDto,
  OfferSortMode,
  OffersResponse,
  ProductOfferGroupDto,
  SyncStatusResponse,
} from "../shared/types.js";
import { ChainFilterBar } from "./components/ChainFilterBar.js";
import { FilterToolbar, type ViewWindow } from "./components/FilterToolbar.js";
import { ProductHistoryModal } from "./components/ProductHistoryModal.js";
import { ProductOfferCard } from "./components/ProductOfferCard.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { SyncStatusPanel } from "./components/SyncStatusPanel.js";
import { formatSyncTimestamp } from "./format.js";

export interface AppProps {
  fetchImpl?: typeof fetch;
}

const defaultFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

function fallbackGroupsFromOffers(offers: OfferDto[]): ProductOfferGroupDto[] {
  return offers.map((offer) => ({
    productId: offer.productId ?? offer.id,
    productName: offer.productName ?? offer.title,
    brand: offer.brand ?? null,
    categoryId: offer.categoryId ?? "kolonial-og-konserves",
    categoryName: offer.categoryName ?? "Tilbud",
    categorySortOrder: 999,
    bestOffer: offer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  }));
}

export function App({ fetchImpl }: AppProps) {
  const fetcher = fetchImpl ?? defaultFetch;

  const [chains, setChains] = useState<ChainDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [defaultChainIds, setDefaultChainIds] = useState<string[]>([]);
  const [defaultIncludeNonFood, setDefaultIncludeNonFood] =
    useState<boolean>(false);

  const [activeChainIds, setActiveChainIds] = useState<string[] | null>(null);
  const [activeWindow, setActiveWindow] = useState<ViewWindow>("current");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortMode, setSortMode] = useState<OfferSortMode>("category");
  const [goodOffersOnly, setGoodOffersOnly] = useState<boolean>(false);
  const [includeNonFood, setIncludeNonFood] = useState<boolean>(false);

  const [groups, setGroups] = useState<ProductOfferGroupDto[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [isInitialized, setIsInitialized] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false);
  const [historyTarget, setHistoryTarget] = useState<{
    productId: string;
    productName: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasAutoCheckedRef = useRef(false);

  const fetchOffers = useCallback(
    async (params: {
      window: ViewWindow;
      chainIds: string[] | null;
      categoryId: string;
      q: string;
      sort: OfferSortMode;
      goodOffersOnly: boolean;
      includeNonFood: boolean;
    }) => {
      const searchParams = new URLSearchParams();
      searchParams.set("window", params.window);
      searchParams.set(
        "includeNonFood",
        params.includeNonFood ? "true" : "false",
      );
      searchParams.set("sort", params.sort);
      if (params.goodOffersOnly) {
        searchParams.set("goodOffersOnly", "true");
      }
      if (params.chainIds !== null) {
        searchParams.set("chainIds", params.chainIds.join(","));
      }
      if (params.categoryId) {
        searchParams.set("categoryId", params.categoryId);
      }
      if (params.q.trim()) {
        searchParams.set("q", params.q.trim());
      }

      const offersRes = await fetcher(`/api/offers?${searchParams.toString()}`);
      if (!offersRes.ok) {
        throw new Error(`Kunne ikke hente tilbud (${offersRes.status})`);
      }

      const data = (await offersRes.json()) as Partial<OffersResponse> & {
        offers?: OfferDto[];
      };

      if (Array.isArray(data.groups)) {
        setGroups(data.groups);
      } else if (Array.isArray(data.offers)) {
        setGroups(fallbackGroupsFromOffers(data.offers));
      } else {
        setGroups([]);
      }
    },
    [fetcher],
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

  const triggerSync = useCallback(
    async (
      trigger: "manual" | "auto",
      offerParams: {
        window: ViewWindow;
        chainIds: string[] | null;
        categoryId: string;
        q: string;
        sort: OfferSortMode;
        goodOffersOnly: boolean;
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

        await Promise.all([fetchSyncStatus(), fetchOffers(offerParams)]);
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
    [fetcher, fetchOffers, fetchSyncStatus],
  );

  // Initial bootstrap: sync status, chains, categories, settings
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setIsLoading(true);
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

        if (!cancelled) {
          setSyncStatus(statusData);
          setChains(loadedChains);
          setCategories(loadedCategories);
          setDefaultChainIds(initialChainIds ?? []);
          setDefaultIncludeNonFood(initialIncludeNonFood);
          setActiveChainIds(initialChainIds);
          setIncludeNonFood(initialIncludeNonFood);
        }

        const initialOfferParams = {
          window: "current" as ViewWindow,
          chainIds: initialChainIds,
          categoryId: "",
          q: "",
          sort: "category" as OfferSortMode,
          goodOffersOnly: false,
          includeNonFood: initialIncludeNonFood,
        };

        await fetchOffers(initialOfferParams);

        if (
          !cancelled &&
          !hasAutoCheckedRef.current &&
          statusData.isStale
        ) {
          hasAutoCheckedRef.current = true;
          await triggerSync("auto", initialOfferParams);
        } else {
          hasAutoCheckedRef.current = true;
        }

        if (!cancelled) {
          setIsInitialized(true);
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
          setIsLoading(false);
        }
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [fetcher, fetchOffers, triggerSync]);

  // Refetch offers whenever filters/sort/chains change after initial bootstrap
  useEffect(() => {
    if (!isInitialized) {
      return;
    }

    let cancelled = false;
    async function reload() {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        await fetchOffers({
          window: activeWindow,
          chainIds: activeChainIds,
          categoryId: selectedCategoryId,
          q: searchQuery,
          sort: sortMode,
          goodOffersOnly,
          includeNonFood,
        });
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Kunne ikke hente tilbud.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void reload();
    return () => {
      cancelled = true;
    };
  }, [
    isInitialized,
    activeWindow,
    activeChainIds,
    selectedCategoryId,
    searchQuery,
    sortMode,
    goodOffersOnly,
    includeNonFood,
    fetchOffers,
  ]);

  const handleManualRefresh = () => {
    void triggerSync("manual", {
      window: activeWindow,
      chainIds: activeChainIds,
      categoryId: selectedCategoryId,
      q: searchQuery,
      sort: sortMode,
      goodOffersOnly,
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

  const handleSaveSettings = async (next: {
    defaultChainIds: string[];
    includeNonFood: boolean;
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
      setActiveChainIds(saved.defaultChainIds);
      setIncludeNonFood(saved.includeNonFood);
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
            <button
              type="button"
              className="secondary-button"
              onClick={() => setIsSettingsOpen((prev) => !prev)}
            >
              Indstillinger
            </button>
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

      {errorMessage ? (
        <div role="alert" className="alert-banner">
          {errorMessage}
        </div>
      ) : null}

      {isSettingsOpen && chains.length > 0 ? (
        <SettingsModal
          chains={chains}
          defaultChainIds={defaultChainIds}
          defaultIncludeNonFood={defaultIncludeNonFood}
          isSaving={isSavingSettings}
          onSave={handleSaveSettings}
          onClose={() => setIsSettingsOpen(false)}
        />
      ) : null}

      {syncStatus ? <SyncStatusPanel syncStatus={syncStatus} /> : null}

      <main>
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

        {isLoading && groups.length === 0 ? (
          <div className="empty-state">Henter tilbud...</div>
        ) : groups.length === 0 ? (
          <div className="empty-state">
            {activeChainIds !== null && activeChainIds.length === 0
              ? "Ingen kæder valgt. Slå en eller flere kæder til ovenfor for at se tilbud."
              : activeWindow === "upcoming"
                ? "Ingen kommende tilbud fundet for dine valgte filtre."
                : "Ingen aktuelle tilbud fundet. Prøv at justere dine filtre eller klik på \"Opdater tilbud\"."}
          </div>
        ) : groupedByCategory && groupedByCategory.length > 1 ? (
          <div className="category-sections">
            {groupedByCategory.map((section) => (
              <section key={section.categoryId} className="category-section">
                <h3 className="category-section-heading">
                  {section.categoryName}{" "}
                  <span className="category-count">({section.items.length})</span>
                </h3>
                <div className="offers-grid">
                  {section.items.map((group) => (
                    <ProductOfferCard
                      key={group.productId}
                      group={group}
                      onOpenHistory={(productId, productName) =>
                        setHistoryTarget({ productId, productName })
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
                onOpenHistory={(productId, productName) =>
                  setHistoryTarget({ productId, productName })
                }
              />
            ))}
          </div>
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
