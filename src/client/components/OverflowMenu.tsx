import { useEffect, useRef, useState } from "react";

export interface OverflowMenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  className?: string;
}

export interface OverflowMenuProps {
  ariaLabel?: string;
  items: readonly OverflowMenuItem[];
  disabled?: boolean;
  wrapperClassName?: string;
  buttonClassName?: string;
  menuClassName?: string;
  captureEscapeInsideDialog?: boolean;
}

/**
 * Shared accessible 3-dot overflow menu button and popup with outside-click
 * and Escape dismissal (supporting capture-phase Escape interception inside SheetModal).
 */
export function OverflowMenu({
  ariaLabel = "Flere handlinger",
  items,
  disabled = false,
  wrapperClassName,
  buttonClassName,
  menuClassName,
  captureEscapeInsideDialog = false,
}: OverflowMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (captureEscapeInsideDialog) {
          // Dismiss only the open overflow menu on Escape so an enclosing SheetModal stays open.
          event.stopImmediatePropagation();
        }
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, captureEscapeInsideDialog);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, captureEscapeInsideDialog);
    };
  }, [isOpen, captureEscapeInsideDialog]);

  return (
    <div className={wrapperClassName} ref={wrapRef}>
      <button
        type="button"
        className={
          buttonClassName
            ? `sheet-overflow-button ${buttonClassName}`
            : "sheet-overflow-button"
        }
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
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

      {isOpen ? (
        <div
          className={
            menuClassName
              ? `sheet-overflow-menu ${menuClassName}`
              : "sheet-overflow-menu"
          }
          role="menu"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={
                item.className
                  ? `sheet-overflow-item ${item.className}`
                  : "sheet-overflow-item"
              }
              disabled={item.disabled}
              onClick={() => {
                setIsOpen(false);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
