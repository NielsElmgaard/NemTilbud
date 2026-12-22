/**
 * Issue #90: what the prototype asks Gemini about one Offer title, and the
 * local cache of its answers.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { alternativeTitles } from "../../../src/server/matching/alternative-offers.js";
import { goldenSet } from "../../../tests/helpers/golden-offer-pairs.js";
import answerKeyJson from "./brand-answer-key.json" with { type: "json" };

export const MODEL = "gemini-3.5-flash-lite";
/** USD per million tokens, standard tier, read from Google's pricing page on 2026-12-22. */
export const PRICE = { input: 0.3, output: 2.5 };
export const DATA_DIR = "data/ai-extraction";

/** One alternative's text (ADR-0010) with the context of its Offer. */
export interface ExtractionInput {
  text: string;
  description: string | null;
  chain: string;
}

export interface ExtractedFields {
  brand: string | null;
  itemText: string;
  variant: string | null;
}

export interface Usage {
  input: number;
  /** Thinking tokens included: they are billed as output. */
  output: number;
}

export interface CacheLine {
  key: string;
  input: ExtractionInput;
  fields: ExtractedFields | null;
  error: string | null;
  usage: Usage;
}

export interface AnswerKeyEntry extends ExtractionInput {
  id: string;
  categoryId: string;
  brand: string | null;
  /** Other spellings or levels of the Brand that also count as correct. */
  accepted?: string[];
}

export const answerKey = answerKeyJson as {
  approval: {
    status: "draft" | "approved";
    approvedBy: string | null;
    approvedOn: string | null;
  };
  entries: AnswerKeyEntry[];
};

/** Made-up texts, so none can come from the answer key or the golden set. */
export const PROMPT_EXAMPLES: readonly {
  text: string;
  fields: ExtractedFields;
}[] = [
  {
    text: "NORDLYS ØKOLOGISK HAVREGRØD MED ÆBLE 500 G",
    fields: {
      brand: "Nordlys",
      itemText: "økologisk havregrød",
      variant: "æble",
    },
  },
  {
    text: "Hakket kalvekød 6-9%",
    fields: { brand: null, itemText: "hakket kalvekød", variant: "6-9%" },
  },
  {
    text: "Castel Moreno Garnacha 2020",
    fields: { brand: "Castel Moreno", itemText: "garnacha", variant: null },
  },
  {
    text: "Sancerre AOP",
    fields: { brand: null, itemText: "sancerre", variant: null },
  },
];

export const SYSTEM_INSTRUCTION = `You read one item from a Danish grocery circular and return its fields as JSON.

- brand: the manufacturer, producer or label that the text itself names, chain private labels included. Write it as the text spells it, in normal capitalisation. For wine it is the producer or the wine's own name. A grape, a region, an appellation, a country, a quality term or the kind of item is never a brand. Return null when the text names no brand. Never infer a brand from the chain or from your knowledge of the item.
- itemText: what the item is, in lower case, without the brand, pack size, price, campaign words and wine vintage. Correct an obvious spelling mistake. Keep words that make it a different item, such as "økologisk", "alkoholfri", "røget" or the cut of meat. When the text names only a brand, name the items the description lists.
- variant: the flavour, fat percentage, size grade or product line the text names, or null. Do not repeat words from itemText.

Use the description only to understand the text. Do not take a brand from it.

Examples:
${PROMPT_EXAMPLES.map(({ text, fields }) => `${text}\n${JSON.stringify(fields)}`).join("\n\n")}`;

export const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    brand: { type: ["string", "null"] },
    itemText: { type: "string" },
    variant: { type: ["string", "null"] },
  },
  required: ["brand", "itemText", "variant"],
};

export const GENERATION_CONFIG = { thinking_level: "minimal" };

/** Changes with everything that can change an answer, so old answers are not reused. */
export const PROMPT_VERSION = hash([
  SYSTEM_INSTRUCTION,
  RESPONSE_SCHEMA,
  GENERATION_CONFIG,
]);

function hash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, 12);
}

export function inputKey({ text, description, chain }: ExtractionInput): string {
  return hash([text, description, chain]);
}

/** The model's answer as fields, or an error: never a silent "no Brand". */
export function parseFields(json: string): ExtractedFields {
  const value = JSON.parse(json) as Record<string, unknown> | null;
  const optional = (name: string): string | null => {
    const field = value?.[name];
    if (field === null) return null;
    if (typeof field !== "string") throw new Error(`${name} is missing`);
    return field.trim() || null;
  };
  const itemText = optional("itemText");
  const brand = optional("brand");
  if (itemText === null && brand === null) throw new Error("empty answer");
  return { brand, itemText: itemText ?? "", variant: optional("variant") };
}

export function cachePath(run: number): string {
  return `${DATA_DIR}/cache/${MODEL}-${PROMPT_VERSION}-run${run}.jsonl`;
}

export function appendCache(run: number, line: CacheLine): void {
  const path = cachePath(run);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
}

/** Every recorded attempt, oldest first; a later one replaces an earlier one. */
export function readCache(run: number): CacheLine[] {
  const path = cachePath(run);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CacheLine);
}

interface ExportedOffer {
  title: string;
  description: string | null;
  chain: string;
}

/** The unique alternatives of the exported Offers, the golden set and the answer key. */
export function allInputs(): ExtractionInput[] {
  const exported = JSON.parse(
    readFileSync(`${DATA_DIR}/offers.json`, "utf8"),
  ) as [{ results: ExportedOffer[] }];
  const offers: ExportedOffer[] = [
    ...goldenSet.flatMap(({ a, b }) => [a, b]),
    ...exported[0].results,
  ];
  const inputs = [
    ...answerKey.entries.map(({ text, description, chain }) => ({
      text,
      description,
      chain,
    })),
    ...offers.flatMap(({ title, description, chain }) =>
      alternativeTitles(title, description).map((text) => ({
        text,
        description,
        chain,
      })),
    ),
  ];
  return [...new Map(inputs.map((input) => [inputKey(input), input])).values()];
}
