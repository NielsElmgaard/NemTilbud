import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type {
  CategoryDto,
  ChainDto,
  CreateWatchRequest,
  StandardUnit,
  UpdateWatchRequest,
  WatchConditionType,
  WatchDto,
  WatchTargetType,
} from "../../shared/types.js";
import { formatWatchCondition } from "../format.js";
import { SheetModal } from "./SheetModal.js";

export interface WatchProductOption {
  productId: string;
  productName: string;
  brand: string | null;
}

export interface WatchesPanelProps {
  watches: WatchDto[];
  chains: ChainDto[];
  categories: CategoryDto[];
  products: WatchProductOption[];
  isBusy: boolean;
  onCreateWatch: (payload: CreateWatchRequest) => Promise<boolean>;
  onUpdateWatch: (id: number, payload: UpdateWatchRequest) => Promise<boolean>;
  onToggleWatchActive: (watch: WatchDto) => void;
  onDeleteWatch: (id: number) => void;
}

function formatTargetSummary(watch: WatchDto): string {
  switch (watch.targetType) {
    case "product":
      return `Produkt: ${watch.targetProductName ?? watch.targetProductId ?? "Ukendt"}`;
    case "brand":
      return `Mærke: ${watch.targetQuery ?? ""}`;
    case "category":
      return `Kategori: ${watch.targetCategoryName ?? watch.targetCategoryId ?? "Ukendt"}`;
    case "keyword":
      return `Søgeord: "${watch.targetQuery ?? ""}"`;
  }
}

function formatChainScope(watch: WatchDto, chains: ChainDto[]): string {
  if (watch.chainIds === null) {
    return "Aktive kæder (standard)";
  }
  if (watch.chainIds.length === 0) {
    return "Ingen kæder valgt";
  }
  const namesById = new Map(chains.map((c) => [c.id, c.name]));
  return watch.chainIds.map((id) => namesById.get(id) ?? id).join(", ");
}

export function WatchesPanel({
  watches,
  chains,
  categories,
  products,
  isBusy,
  onCreateWatch,
  onUpdateWatch,
  onToggleWatchActive,
  onDeleteWatch,
}: WatchesPanelProps) {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingWatchId, setEditingWatchId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [targetType, setTargetType] = useState<WatchTargetType>("keyword");
  const [targetProductId, setTargetProductId] = useState<string>("");
  const [targetCategoryId, setTargetCategoryId] = useState<string>(
    categories[0]?.id ?? "",
  );
  const [targetQuery, setTargetQuery] = useState<string>("");
  const [conditionType, setConditionType] = useState<WatchConditionType>("any");
  const [thresholdValue, setThresholdValue] = useState<string>("");
  const [thresholdUnit, setThresholdUnit] = useState<StandardUnit>("kg");
  const [useDefaultChains, setUseDefaultChains] = useState<boolean>(true);
  const [selectedChainIds, setSelectedChainIds] = useState<string[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [openMenuWatchId, setOpenMenuWatchId] = useState<number | null>(null);
  const openMenuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (openMenuWatchId === null) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        openMenuWrapRef.current &&
        !openMenuWrapRef.current.contains(event.target as Node)
      ) {
        setOpenMenuWatchId(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenuWatchId(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenuWatchId]);

  const knownBrands = useMemo(() => {
    const set = new Set<string>();
    for (const product of products) {
      if (product.brand) {
        set.add(product.brand);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, "da-DK"));
  }, [products]);

  const productOptions = useMemo(() => {
    const byId = new Map(products.map((p) => [p.productId, p]));
    if (
      editingWatchId !== null &&
      targetProductId &&
      !byId.has(targetProductId)
    ) {
      const editingWatch = watches.find((w) => w.id === editingWatchId);
      if (editingWatch?.targetProductId === targetProductId) {
        byId.set(targetProductId, {
          productId: targetProductId,
          productName: editingWatch.targetProductName ?? targetProductId,
          brand: null,
        });
      }
    }
    return [...byId.values()].sort((a, b) =>
      a.productName.localeCompare(b.productName, "da-DK"),
    );
  }, [products, editingWatchId, targetProductId, watches]);

  const resetForm = () => {
    setEditingWatchId(null);
    setName("");
    setTargetType("keyword");
    setTargetProductId(products[0]?.productId ?? "");
    setTargetCategoryId(categories[0]?.id ?? "");
    setTargetQuery("");
    setConditionType("any");
    setThresholdValue("");
    setThresholdUnit("kg");
    setUseDefaultChains(true);
    setSelectedChainIds([]);
    setValidationError(null);
  };

  const handleOpenCreate = () => {
    setOpenMenuWatchId(null);
    resetForm();
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    resetForm();
    setIsFormOpen(false);
  };

  const handleStartEdit = (watch: WatchDto) => {
    setOpenMenuWatchId(null);
    setEditingWatchId(watch.id);
    setName(watch.name);
    setTargetType(watch.targetType);
    setTargetProductId(watch.targetProductId ?? products[0]?.productId ?? "");
    setTargetCategoryId(
      watch.targetCategoryId ?? categories[0]?.id ?? "",
    );
    setTargetQuery(watch.targetQuery ?? "");
    setConditionType(watch.conditionType);
    setThresholdValue(
      watch.thresholdValue !== null ? String(watch.thresholdValue) : "",
    );
    setThresholdUnit(watch.thresholdUnit ?? "kg");
    if (watch.chainIds === null) {
      setUseDefaultChains(true);
      setSelectedChainIds([]);
    } else {
      setUseDefaultChains(false);
      setSelectedChainIds([...watch.chainIds]);
    }
    setValidationError(null);
    setIsFormOpen(true);
  };

  const handleToggleChainSelection = (chainId: string) => {
    setSelectedChainIds((prev) =>
      prev.includes(chainId)
        ? prev.filter((id) => id !== chainId)
        : [...prev, chainId],
    );
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    const resolvedProductId =
      targetType === "product"
        ? targetProductId || products[0]?.productId || ""
        : null;
    const resolvedCategoryId =
      targetType === "category"
        ? targetCategoryId || categories[0]?.id || ""
        : null;
    const resolvedQuery =
      targetType === "brand" || targetType === "keyword"
        ? targetQuery.trim()
        : null;

    if (targetType === "product" && !resolvedProductId) {
      setValidationError("Vælg et produkt at overvåge.");
      return;
    }
    if (targetType === "category" && !resolvedCategoryId) {
      setValidationError("Vælg en kategori at overvåge.");
      return;
    }
    if (
      (targetType === "brand" || targetType === "keyword") &&
      !resolvedQuery
    ) {
      setValidationError(
        targetType === "brand"
          ? "Indtast et mærke at overvåge."
          : "Indtast et søgeord at overvåge.",
      );
      return;
    }

    let parsedThreshold: number | null = null;
    if (conditionType !== "any") {
      const normalizedNumber = Number(thresholdValue.replace(",", ".").trim());
      if (!Number.isFinite(normalizedNumber) || normalizedNumber <= 0) {
        setValidationError("Indtast en gyldig maks. pris større end 0.");
        return;
      }
      parsedThreshold = normalizedNumber;
    }

    if (!useDefaultChains && selectedChainIds.length === 0) {
      setValidationError(
        "Vælg mindst én kæde eller brug dine aktive kæder.",
      );
      return;
    }

    const payload: CreateWatchRequest = {
      name: name.trim() || undefined,
      targetType,
      targetProductId: resolvedProductId,
      targetCategoryId: resolvedCategoryId,
      targetQuery: resolvedQuery,
      conditionType,
      thresholdValue: parsedThreshold,
      thresholdUnit: conditionType === "max_unit_price" ? thresholdUnit : null,
      chainIds: useDefaultChains ? null : selectedChainIds,
    };

    const ok =
      editingWatchId !== null
        ? await onUpdateWatch(editingWatchId, payload)
        : await onCreateWatch(payload);

    if (ok) {
      resetForm();
      setIsFormOpen(false);
    }
  };

  return (
    <section className="watches-panel" aria-label="Mine overvågninger">
      <div className="watch-section-header">
        <div>
          <h2 className="section-heading">Mine overvågninger</h2>
          <p className="watch-section-subtitle">
            Overvåg produkter, mærker, kategorier eller søgeord automatisk ved
            hver opdatering af tilbudsaviserne.
          </p>
        </div>

        <button
          type="button"
          className="refresh-button watches-new-button"
          onClick={handleOpenCreate}
          disabled={isBusy}
        >
          + Ny overvågning
        </button>
      </div>

      {isFormOpen ? (
        <SheetModal
          title={
            editingWatchId !== null ? "Rediger overvågning" : "Ny overvågning"
          }
          className="watch-form-sheet"
          onClose={handleCloseForm}
        >
          <form className="watch-form" onSubmit={(e) => void handleSubmit(e)}>
            <div className="watch-form-grid">
              <label className="watch-field">
                <span className="watch-field-label">Overvågningstype</span>
                <select
                  className="filter-select"
                  value={targetType}
                  onChange={(e) => {
                    const nextType = e.target.value as WatchTargetType;
                    setTargetType(nextType);
                    if (
                      nextType === "product" &&
                      !targetProductId &&
                      products[0]
                    ) {
                      setTargetProductId(products[0].productId);
                    }
                    if (
                      nextType === "category" &&
                      !targetCategoryId &&
                      categories[0]
                    ) {
                      setTargetCategoryId(categories[0].id);
                    }
                  }}
                  disabled={isBusy}
                >
                  <option value="keyword">Søgeord</option>
                  <option value="product">Produkt</option>
                  <option value="brand">Mærke</option>
                  <option value="category">Kategori</option>
                </select>
              </label>

              {targetType === "product" ? (
                <label className="watch-field">
                  <span className="watch-field-label">Produkt</span>
                  <select
                    className="filter-select"
                    value={targetProductId}
                    onChange={(e) => setTargetProductId(e.target.value)}
                    disabled={isBusy || productOptions.length === 0}
                  >
                    {productOptions.length === 0 ? (
                      <option value="">Ingen produkter indlæst</option>
                    ) : (
                      productOptions.map((product) => (
                        <option
                          key={product.productId}
                          value={product.productId}
                        >
                          {product.productName}
                        </option>
                      ))
                    )}
                  </select>
                </label>
              ) : targetType === "category" ? (
                <label className="watch-field">
                  <span className="watch-field-label">Kategori</span>
                  <select
                    className="filter-select"
                    value={targetCategoryId}
                    onChange={(e) => setTargetCategoryId(e.target.value)}
                    disabled={isBusy}
                  >
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : targetType === "brand" ? (
                <label className="watch-field">
                  <span className="watch-field-label">Mærke</span>
                  <input
                    type="text"
                    className="search-input"
                    list="watch-brand-suggestions"
                    placeholder="f.eks. Arla, Lurpak, Änglamark"
                    value={targetQuery}
                    onChange={(e) => setTargetQuery(e.target.value)}
                    disabled={isBusy}
                  />
                  <datalist id="watch-brand-suggestions">
                    {knownBrands.map((brand) => (
                      <option key={brand} value={brand} />
                    ))}
                  </datalist>
                </label>
              ) : (
                <label className="watch-field">
                  <span className="watch-field-label">Søgeord</span>
                  <input
                    type="text"
                    className="search-input"
                    placeholder="f.eks. kaffe, øko mælk, skrabeæg"
                    value={targetQuery}
                    onChange={(e) => setTargetQuery(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
              )}

              <label className="watch-field">
                <span className="watch-field-label">Navn (valgfrit)</span>
                <input
                  type="text"
                  className="search-input"
                  placeholder="Udfyldes automatisk hvis tomt"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isBusy}
                />
              </label>

              <label className="watch-field">
                <span className="watch-field-label">Prisbetingelse</span>
                <select
                  className="filter-select"
                  value={conditionType}
                  onChange={(e) =>
                    setConditionType(e.target.value as WatchConditionType)
                  }
                  disabled={isBusy}
                >
                  <option value="any">Alle matchende tilbud</option>
                  <option value="max_total_price">Maks. totalpris</option>
                  <option value="max_unit_price">Maks. enhedspris</option>
                </select>
              </label>

              {conditionType !== "any" ? (
                <label className="watch-field">
                  <span className="watch-field-label">Maks. pris (kr.)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="search-input"
                    placeholder={
                      conditionType === "max_unit_price"
                        ? "f.eks. 55"
                        : "f.eks. 15"
                    }
                    value={thresholdValue}
                    onChange={(e) => setThresholdValue(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
              ) : null}

              {conditionType === "max_unit_price" ? (
                <label className="watch-field">
                  <span className="watch-field-label">Enhed</span>
                  <select
                    className="filter-select"
                    value={thresholdUnit}
                    onChange={(e) =>
                      setThresholdUnit(e.target.value as StandardUnit)
                    }
                    disabled={isBusy}
                  >
                    <option value="kg">kr/kg</option>
                    <option value="l">kr/l</option>
                    <option value="stk">kr/stk</option>
                  </select>
                </label>
              ) : null}
            </div>

            <fieldset className="watch-chains-fieldset">
              <legend className="watch-field-label">Kæder</legend>
              <label className="settings-checkbox watch-chain-check">
                <input
                  type="checkbox"
                  checked={useDefaultChains}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setUseDefaultChains(next);
                    if (next) {
                      setSelectedChainIds([]);
                    }
                  }}
                  disabled={isBusy}
                />
                <span>Brug mine aktive kæder (standard)</span>
              </label>

              {!useDefaultChains ? (
                <div className="watch-chain-options">
                  {chains.map((chain) => (
                    <label
                      key={chain.id}
                      className="settings-checkbox watch-chain-check"
                    >
                      <input
                        type="checkbox"
                        checked={selectedChainIds.includes(chain.id)}
                        onChange={() => handleToggleChainSelection(chain.id)}
                        disabled={isBusy}
                      />
                      <span>{chain.name}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </fieldset>

            {validationError ? (
              <div role="alert" className="alert-banner">
                {validationError}
              </div>
            ) : null}

            <div className="watch-form-actions">
              <button type="submit" className="refresh-button" disabled={isBusy}>
                {editingWatchId !== null
                  ? "Gem ændringer"
                  : "Opret overvågning"}
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={handleCloseForm}
                disabled={isBusy}
              >
                Annuller
              </button>
            </div>
          </form>
        </SheetModal>
      ) : null}

      {watches.length === 0 ? (
        <div className="empty-state">
          Du har ingen overvågninger endnu. Tryk på + Ny overvågning for at
          komme i gang.
        </div>
      ) : (
        <ul className="watches-list">
          {watches.map((watch) => {
            const isMenuOpen = openMenuWatchId === watch.id;
            return (
              <li
                key={watch.id}
                className={`watch-item ${watch.isActive ? "" : "is-paused"}`}
              >
                <div className="watch-item-info">
                  <div className="watch-item-top">
                    <strong className="watch-item-name">{watch.name}</strong>
                    <span
                      className={`watch-status-pill ${
                        watch.isActive ? "active" : "paused"
                      }`}
                    >
                      {watch.isActive ? "Aktiv" : "Pauset"}
                    </span>
                  </div>
                  <div className="watch-item-meta">
                    <span>{formatTargetSummary(watch)}</span>
                    <span>·</span>
                    <span>
                      {formatWatchCondition(
                        watch.conditionType,
                        watch.thresholdValue,
                        watch.thresholdUnit,
                      )}
                    </span>
                    <span>·</span>
                    <span>{formatChainScope(watch, chains)}</span>
                  </div>
                </div>

                <div
                  className="watch-row-menu-wrap"
                  ref={isMenuOpen ? openMenuWrapRef : undefined}
                >
                  <button
                    type="button"
                    className="sheet-overflow-button"
                    aria-label={`Handlinger for ${watch.name}`}
                    aria-haspopup="menu"
                    aria-expanded={isMenuOpen}
                    disabled={isBusy}
                    onClick={() =>
                      setOpenMenuWatchId((prev) =>
                        prev === watch.id ? null : watch.id,
                      )
                    }
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <circle cx="5" cy="12" r="1.75" />
                      <circle cx="12" cy="12" r="1.75" />
                      <circle cx="19" cy="12" r="1.75" />
                    </svg>
                  </button>

                  {isMenuOpen ? (
                    <div className="sheet-overflow-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="sheet-overflow-item"
                        onClick={() => handleStartEdit(watch)}
                        disabled={isBusy}
                      >
                        Rediger
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="sheet-overflow-item"
                        onClick={() => {
                          setOpenMenuWatchId(null);
                          onToggleWatchActive(watch);
                        }}
                        disabled={isBusy}
                      >
                        {watch.isActive ? "Sæt på pause" : "Genoptag"}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="sheet-overflow-item watch-menu-item--danger"
                        onClick={() => {
                          setOpenMenuWatchId(null);
                          onDeleteWatch(watch.id);
                        }}
                        disabled={isBusy}
                      >
                        Slet
                      </button>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
