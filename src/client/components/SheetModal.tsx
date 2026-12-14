import { useEffect, useId, type ReactNode } from "react";

export interface SheetModalProps {
  title: string;
  ariaLabel?: string;
  subtitle?: ReactNode;
  headerActions?: ReactNode;
  footer?: ReactNode;
  closeLabel?: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Reusable single-layer overlay primitive: bottom sheet on mobile (< 768 px)
 * and centered dialog on tablet/desktop (>= 768 px).
 */
export function SheetModal({
  title,
  ariaLabel,
  subtitle,
  headerActions,
  footer,
  closeLabel = "Luk",
  className,
  onClose,
  children,
}: SheetModalProps) {
  const headingId = useId();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  return (
    <div
      className="sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        className={className ? `sheet-dialog ${className}` : "sheet-dialog"}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : headingId}
      >
        <header className="sheet-header">
          <div className="sheet-header-text">
            <h2 id={headingId} className="sheet-title">
              {title}
            </h2>
            {subtitle ? <div className="sheet-subtitle">{subtitle}</div> : null}
          </div>
          <div className="sheet-header-actions">
            {headerActions}
            <button
              type="button"
              className="sheet-close-button"
              aria-label={closeLabel}
              onClick={onClose}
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
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        </header>
        <div className="sheet-body">{children}</div>
        {footer ? <footer className="sheet-footer">{footer}</footer> : null}
      </section>
    </div>
  );
}
