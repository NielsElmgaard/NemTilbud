import { useCallback, useEffect } from "react";

export interface PrototypeVariantOption<T extends string = string> {
  key: T;
  label: string;
}

export interface PrototypeSwitcherProps<T extends string = string> {
  variants: readonly PrototypeVariantOption<T>[];
  current: T;
  onChange: (next: T) => void;
  /** Optional quick info about the active scenario, surfaced next to the label. */
  statusText?: string;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function isDevMode(): boolean {
  return (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;
}

/**
 * Shared floating bottom-center prototype switcher (dev-only).
 * Cycles `?variant=` via arrow buttons or ←/→ keys.
 */
export function PrototypeSwitcher<T extends string>({
  variants,
  current,
  onChange,
  statusText,
}: PrototypeSwitcherProps<T>) {
  if (!isDevMode() || variants.length === 0) {
    return null;
  }

  const currentIndex = Math.max(
    0,
    variants.findIndex((item) => item.key === current),
  );
  const activeOption = variants[currentIndex] ?? variants[0]!;

  const step = useCallback(
    (delta: number) => {
      const nextIndex =
        (currentIndex + delta + variants.length) % variants.length;
      const next = variants[nextIndex];
      if (next) {
        onChange(next.key);
      }
    },
    [currentIndex, variants, onChange],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        step(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        step(1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [step]);

  return (
    <aside
      className="proto-switcher"
      aria-label="Prototype-varianter"
      data-testid="prototype-switcher"
    >
      <button
        type="button"
        className="proto-switcher-arrow"
        aria-label="Forrige prototype-variant"
        onClick={() => step(-1)}
      >
        ←
      </button>
      <div className="proto-switcher-meta">
        <span className="proto-switcher-label">
          <strong>{activeOption.key}</strong> ({activeOption.label})
        </span>
        {statusText ? (
          <span className="proto-switcher-status">{statusText}</span>
        ) : null}
      </div>
      <button
        type="button"
        className="proto-switcher-arrow"
        aria-label="Næste prototype-variant"
        onClick={() => step(1)}
      >
        →
      </button>
    </aside>
  );
}
