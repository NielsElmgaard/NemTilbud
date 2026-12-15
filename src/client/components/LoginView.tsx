import { useId, useState, type FormEvent } from "react";

export interface LoginViewProps {
  isSubmitting: boolean;
  errorMessage: string | null;
  onLogin: (password: string) => Promise<void>;
}

/** Mobile-first Danish password login screen for NemTilbud. */
export function LoginView({
  isSubmitting,
  errorMessage,
  onLogin,
}: LoginViewProps) {
  const passwordInputId = useId();
  const [password, setPassword] = useState("");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await onLogin(password);
  };

  return (
    <div className="login-shell">
      <main className="login-card">
        <h1 className="login-title">NemTilbud</h1>
        <p className="login-subtitle">
          Log ind med adgangskoden for at se tilbud, indkøbsliste og
          overvågninger.
        </p>

        <form className="login-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="login-field">
            <label htmlFor={passwordInputId} className="login-label">
              Adgangskode
            </label>
            <input
              id={passwordInputId}
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="login-input"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={isSubmitting}
              autoFocus
            />
          </div>

          {errorMessage ? (
            <div role="alert" className="alert-banner">
              {errorMessage}
            </div>
          ) : null}

          <button
            type="submit"
            className="refresh-button login-submit-button"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Logger ind..." : "Log ind"}
          </button>
        </form>
      </main>
    </div>
  );
}
