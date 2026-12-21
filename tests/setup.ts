import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";

// No test may reach the real app API because the developer's shell has its key.
delete process.env.ETILBUDSAVIS_APP_API_KEY;

afterEach(() => {
  if (typeof window !== "undefined") {
    window.history.replaceState(null, "", "/");
  }
});
