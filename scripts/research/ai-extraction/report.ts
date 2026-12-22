/**
 * Issue #90: compares the three variants from the cached answers. No API calls.
 * Run from the repo root:
 *   npx tsx scripts/research/ai-extraction/report.ts > data/ai-extraction/report.md
 */
import {
  DeterministicOfferClassifier,
  extractBrand,
  slugifyDanish,
} from "../../../src/server/matching/offer-classifier.js";
import {
  describePair,
  goldenSet,
  scoreGoldenSet,
} from "../../../tests/helpers/golden-offer-pairs.js";
import { type BrandScore, scoreBrands } from "./brand-score.js";
import {
  allInputs,
  answerKey,
  type AnswerKeyEntry,
  type CacheLine,
  type ExtractedFields,
  type ExtractionInput,
  inputKey,
  MODEL,
  PRICE,
  PROMPT_VERSION,
  readCache,
} from "./extraction.js";
import {
  AiFieldsClassifier,
  fieldsKey,
  proposedBrands,
  withBrands,
} from "./variants.js";

const WINE_CATEGORY = "oel-vin-og-spiritus";
const NEW_TITLES_A_DAY = 350;

const lines = [readCache(1), readCache(2)] as const;
const inputs = allInputs();
const inputKeys = new Set(inputs.map(inputKey));

/** The latest answer per input, null when every attempt failed. */
function latest(attempts: readonly CacheLine[]) {
  const answers = new Map<string, ExtractedFields | null>();
  for (const { key, fields } of attempts) {
    if (inputKeys.has(key)) answers.set(key, fields);
  }
  return answers;
}
const runs = [latest(lines[0]), latest(lines[1])] as const;
const lookup = (input: ExtractionInput) => runs[0].get(inputKey(input)) ?? null;
const newBrands = proposedBrands(inputs.map((i) => lookup(i)?.brand ?? null));

const rules = new DeterministicOfferClassifier();
const brandByRules = (entry: AnswerKeyEntry) => extractBrand(entry.text).brand;
const golden = {
  "1. Rules": scoreGoldenSet(rules),
  "2. AI Brands + rules": withBrands(newBrands, () => scoreGoldenSet(rules)),
  "3. AI fields": scoreGoldenSet(new AiFieldsClassifier(lookup)),
};
function brandScores(entries: readonly AnswerKeyEntry[]) {
  return {
    "1. Rules": scoreBrands(entries, brandByRules),
    "2. AI Brands + rules": withBrands(newBrands, () =>
      scoreBrands(entries, brandByRules),
    ),
    "3. AI fields": scoreBrands(entries, (entry) => lookup(entry)?.brand),
  };
}

const percent = (part: number, whole: number) =>
  whole === 0 ? "n/a" : `${((100 * part) / whole).toFixed(1)} %`;
const out = (text = "") => console.log(text);
const list = (items: readonly string[]) =>
  out(items.length ? items.map((item) => `- ${item}`).join("\n") : "None.");

function brandTable(scores: Record<string, BrandScore>) {
  out("| Variant | Returned Brands correct | Titles with correct Brand | No answer |");
  out("|---|---|---|---|");
  for (const [name, s] of Object.entries(scores)) {
    out(
      `| ${name} | ${s.returnedCorrect}/${s.returned} (${percent(s.returnedCorrect, s.returned)}) | ${s.correct}/${s.titles} (${percent(s.correct, s.titles)}) | ${s.failed} |`,
    );
  }
  out();
}

const answered = inputs.filter((input) => lookup(input)).length;
const approved = answerKey.approval.status === "approved";
out(`# AI extraction report (#90)`);
out();
out(`Model \`${MODEL}\`, prompt \`${PROMPT_VERSION}\`. ${answered} of ${inputs.length} inputs answered in run 1.`);
if (answered < inputs.length) {
  out();
  out(`**INCOMPLETE: ${inputs.length - answered} inputs have no answer, so the scores of variants 2 and 3 are not valid yet.**`);
}
out();
out("## Golden set");
out();
out("| Variant | Wrong Merges | Missed Merges |");
out("|---|---|---|");
for (const [name, score] of Object.entries(golden)) {
  out(`| ${name} | ${score.wrongMerges.length} | ${score.missedMerges.length} |`);
}
out();
const outcome = (score: (typeof golden)["1. Rules"], id: string) =>
  score.wrongMerges.some((p) => p.id === id)
    ? "Wrong Merge"
    : score.missedMerges.some((p) => p.id === id)
      ? "Missed Merge"
      : "correct";
for (const name of ["2. AI Brands + rules", "3. AI fields"] as const) {
  out(`### Pairs that changed: ${name}`);
  out();
  list(
    goldenSet.flatMap((pair) => {
      const before = outcome(golden["1. Rules"], pair.id);
      const after = outcome(golden[name], pair.id);
      return before === after
        ? []
        : [`${before} → ${after}: ${describePair(pair)}`];
    }),
  );
  out();
}

const all = brandScores(answerKey.entries);
out("## Brand");
out();
out(
  approved
    ? `Answer key approved by ${answerKey.approval.approvedBy} on ${answerKey.approval.approvedOn}.`
    : "**Preliminary: the answer key is a draft that Niels has not approved.**",
);
out();
brandTable(all);
out("### Øl, vin & spiritus only");
out();
brandTable(
  brandScores(answerKey.entries.filter((e) => e.categoryId === WINE_CATEGORY)),
);
for (const name of Object.keys(all) as (keyof typeof all)[]) {
  out(`### Mistakes: ${name}`);
  out();
  list(all[name].mistakes);
  out();
}

out("## Stability");
out();
const both = inputs.flatMap((input) => {
  const first = runs[0].get(inputKey(input));
  const second = runs[1].get(inputKey(input));
  return first && second ? [{ input, first, second }] : [];
});
if (both.length === 0) {
  out("Run 2 has not been made.");
} else {
  const differ = (of: (fields: ExtractedFields) => string | null) =>
    both.filter(({ first, second }) => of(first) !== of(second)).length;
  out(`${both.length} inputs answered in both runs. Different answers:`);
  out();
  for (const [name, count] of [
    ["brand, ignoring case and punctuation", differ((f) => slugifyDanish(f.brand ?? ""))],
    ["itemText, ignoring case and punctuation", differ((f) => slugifyDanish(f.itemText))],
    ["key of variant 3", differ(fieldsKey)],
  ] as const) {
    out(`- ${name}: ${count} (${percent(count, both.length)})`);
  }
}
out();

out("## Failures and cost");
out();
const attempts = lines.flat();
const failures = attempts.filter((line) => line.error);
out(`${attempts.length} extractions, ${failures.length} failed.`);
out();
const cost = (usage: { input: number; output: number }) =>
  (usage.input * PRICE.input + usage.output * PRICE.output) / 1_000_000;
const used = attempts.reduce(
  (sum, { usage }) => ({
    input: sum.input + usage.input,
    output: sum.output + usage.output,
  }),
  { input: 0, output: 0 },
);
out(`Used ${used.input} input and ${used.output} output tokens. Free on the free tier; $${cost(used).toFixed(2)} at paid prices.`);
if (attempts.length > 0) {
  const daily = (cost(used) / attempts.length) * NEW_TITLES_A_DAY;
  out(`At ${NEW_TITLES_A_DAY} new titles a day: $${daily.toFixed(3)} a day, $${(daily * 30).toFixed(2)} a month at paid prices.`);
}
out();

out("## Brands the model proposes for the fixed list");
out();
list(newBrands.map(({ name, count }) => `${name} (${count})`));
