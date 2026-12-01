import type { AliasRuleDto, AliasRuleType } from "../../shared/types.js";
import { formatSyncTimestamp } from "../format.js";

export interface AliasRulesModalProps {
  rules: readonly AliasRuleDto[];
  isLoading: boolean;
  deletingRuleId: number | null;
  onDeleteRule: (ruleId: number) => Promise<void>;
  onClose: () => void;
}

function formatRuleTypeLabel(ruleType: AliasRuleType): string {
  switch (ruleType) {
    case "product_merge":
      return "Produktsammensmeltning";
    case "category_reassignment":
      return "Kategoriskift";
    case "offer_product_reassignment":
      return "Tilbudsflytning";
  }
}

export function AliasRulesModal({
  rules,
  isLoading,
  deletingRuleId,
  onDeleteRule,
  onClose,
}: AliasRulesModalProps) {
  return (
    <section
      className="settings-panel alias-rules-panel"
      role="dialog"
      aria-label="Aliasregler"
    >
      <div className="settings-panel-header">
        <div>
          <h2 className="settings-panel-title">Gemte aliasregler</h2>
          <p className="settings-hint">
            Dine rettelser gemmes permanent og anvendes automatisk før
            standardmatchning ved alle fremtidige opdateringer af tilbudsaviser.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={onClose}
        >
          Luk
        </button>
      </div>

      {isLoading ? (
        <div className="alias-rules-empty">Henter aliasregler...</div>
      ) : rules.length === 0 ? (
        <div className="alias-rules-empty">
          Ingen gemte aliasregler endnu. Brug &quot;Sammensmelt&quot; eller
          &quot;Ret match&quot; på et produktkort for at oprette en regel.
        </div>
      ) : (
        <ul className="alias-rules-list">
          {rules.map((rule) => {
            const targetSummary =
              rule.ruleType === "category_reassignment"
                ? (rule.targetCategoryName ?? rule.targetCategoryId ?? "Ukendt kategori")
                : rule.targetProductName
                  ? rule.targetCategoryName
                    ? `${rule.targetProductName} (${rule.targetCategoryName})`
                    : rule.targetProductName
                  : (rule.targetProductId ?? "Ukendt produkt");

            return (
              <li key={rule.id} className="alias-rule-item">
                <div className="alias-rule-info">
                  <div className="alias-rule-top">
                    <span className={`rule-type-pill ${rule.ruleType}`}>
                      {formatRuleTypeLabel(rule.ruleType)}
                    </span>
                    <span className="alias-rule-date">
                      Opdateret: {formatSyncTimestamp(rule.updatedAt)}
                    </span>
                  </div>
                  <div className="alias-rule-mapping">
                    <strong className="alias-rule-source">
                      {rule.sourceLabel}
                    </strong>
                    <span className="alias-rule-arrow" aria-hidden="true">
                      →
                    </span>
                    <span className="alias-rule-target">{targetSummary}</span>
                  </div>
                </div>

                <button
                  type="button"
                  className="danger-button"
                  disabled={deletingRuleId === rule.id}
                  onClick={() => void onDeleteRule(rule.id)}
                >
                  {deletingRuleId === rule.id ? "Sletter..." : "Slet"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
