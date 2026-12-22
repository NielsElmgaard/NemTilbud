import { appendFileSync } from "node:fs";
import type { UncategorizedTitle } from "../ingestion/sync-service.js";

/**
 * Logs the titles of a sync's new Offers that no Category rule matched, and
 * adds them to the run's summary page in GitHub Actions (#172). A summary that
 * cannot be written is only logged: it never affects the sync.
 */
export function reportUncategorizedTitles(
  titles: readonly UncategorizedTitle[],
): void {
  const heading = `Nye titler uden kategoriregel: ${titles.length}`;
  const lines = titles.map(
    ({ chainName, title }) => `${chainName}: ${title.replace(/\s+/g, " ")}`,
  );
  console.log([heading, ...lines.map((line) => `  ${line}`)].join("\n"));

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) {
    return;
  }
  // A code block, so that nothing in a Circular's title is read as Markdown.
  const list =
    lines.length > 0 ? `\n\`\`\`text\n${lines.join("\n")}\n\`\`\`\n` : "";
  try {
    appendFileSync(summaryPath, `### ${heading}\n${list}`);
  } catch (error) {
    console.warn(
      `Kunne ikke skrive kørslens oversigt: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
