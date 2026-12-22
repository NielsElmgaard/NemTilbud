/**
 * Issue #90: asks Gemini for the fields of every input and caches the answers.
 * Run from the repo root (see README.md):
 *   npx tsx --env-file=.env scripts/research/ai-extraction/extract.ts --run 1 [--limit 20]
 */
import { parseArgs } from "node:util";
import {
  allInputs,
  appendCache,
  BATCH_SIZE,
  cachePath,
  type ExtractedFields,
  type ExtractionInput,
  GENERATION_CONFIG,
  hash,
  inputKey,
  MODEL,
  parseBatch,
  PRICE,
  readCache,
  RESPONSE_SCHEMA,
  SYSTEM_INSTRUCTION,
  type Usage,
} from "./extraction.js";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const CONCURRENCY = 4;
const MAX_ATTEMPTS = 6;

/** A problem every request would hit, such as a rejected key. */
class FatalError extends Error {}

interface InteractionResponse {
  status?: string;
  steps?: { type: string; content?: { type: string; text?: string }[] }[];
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_thought_tokens?: number;
  };
}

async function request(batch: readonly ExtractionInput[]): Promise<InteractionResponse> {
  for (let attempt = 1; ; attempt += 1) {
    let problem: string;
    let retryAfter = 0;
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Api-Revision": "2026-05-20",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          model: MODEL,
          store: false,
          system_instruction: SYSTEM_INSTRUCTION,
          input: JSON.stringify(
            batch.map((item, index) => ({ id: index + 1, ...item })),
          ),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: RESPONSE_SCHEMA,
          },
          generation_config: GENERATION_CONFIG,
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (response.ok) return (await response.json()) as InteractionResponse;
      problem = `HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`;
      if (response.status !== 429 && response.status < 500) {
        throw new FatalError(problem);
      }
      // The free tier names the wait in its message, not in a header.
      retryAfter =
        Number(response.headers.get("retry-after")) ||
        Number(/retry in (\d+)s/.exec(problem)?.[1] ?? 0);
    } catch (error) {
      if (error instanceof FatalError) throw error;
      problem = String(error);
    }
    console.error(`Attempt ${attempt}: ${problem}`);
    if (attempt === MAX_ATTEMPTS) throw new Error(problem);
    const seconds = Math.max(retryAfter, 2 ** attempt);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

async function extract(batch: readonly ExtractionInput[]): Promise<void> {
  const usage: Usage = { input: 0, output: 0 };
  let answers: (ExtractedFields | Error)[];
  try {
    const response = await request(batch);
    usage.input = response.usage?.total_input_tokens ?? 0;
    usage.output =
      (response.usage?.total_output_tokens ?? 0) +
      (response.usage?.total_thought_tokens ?? 0);
    if (response.status !== "completed") {
      throw new Error(`status ${response.status}`);
    }
    const text = (response.steps ?? [])
      .filter((step) => step.type === "model_output")
      .flatMap((step) => step.content ?? [])
      .map((content) => content.text ?? "")
      .join("");
    answers = parseBatch(text, batch.length);
  } catch (caught) {
    if (caught instanceof FatalError) throw caught;
    answers = batch.map(() => caught as Error);
  }
  batch.forEach((input, index) => {
    const answer = answers[index]!;
    const isError = answer instanceof Error;
    appendCache(run, {
      key: inputKey(input),
      input,
      fields: isError ? null : answer,
      error: isError ? String(answer) : null,
      // The whole request's tokens are on its first item.
      usage: index === 0 ? usage : { input: 0, output: 0 },
    });
    if (isError) failed += 1;
  });
  done += batch.length;
  total.input += usage.input;
  total.output += usage.output;
  console.log(`${done}/${pending.length}`);
}

const { values } = parseArgs({
  options: {
    run: { type: "string", default: "1" },
    limit: { type: "string" },
  },
});
const run = Number(values.run);
const limit = values.limit === undefined ? Infinity : Number(values.limit);
if (!Number.isInteger(run) || run < 1 || !(limit > 0)) {
  console.error("usage: extract.ts [--run 1] [--limit 20]");
  process.exit(2);
}
const apiKey = process.env.GEMINI_API_KEY ?? "";
if (!apiKey) {
  console.error("GEMINI_API_KEY is not set; see README.md");
  process.exit(2);
}

const answered = new Set(
  readCache(run)
    .filter((line) => line.fields)
    .map((line) => line.key),
);
const inputs = allInputs();
const pending = inputs
  .filter((input) => !answered.has(inputKey(input)))
  // Another order per run, so an answer that depends on its batch shows up.
  .map((input) => ({ input, order: hash([run, inputKey(input)]) }))
  .sort((a, b) => a.order.localeCompare(b.order))
  .map(({ input }) => input)
  .slice(0, limit);
console.log(`${inputs.length} inputs, ${pending.length} to ask ${MODEL}`);

let done = 0;
let failed = 0;
const total: Usage = { input: 0, output: 0 };
const queue = Array.from(
  { length: Math.ceil(pending.length / BATCH_SIZE) },
  (_, index) => pending.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE),
);
try {
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        await extract(next);
      }
    }),
  );
} catch (error) {
  console.error(`Stopped: ${String(error)}`);
  process.exit(1);
}
const cost =
  (total.input * PRICE.input + total.output * PRICE.output) / 1_000_000;
console.log(
  `${done} asked, ${failed} failed, ${total.input} input and ${total.output} output tokens, $${cost.toFixed(3)} at paid prices`,
);
console.log(`Cached in ${cachePath(run)}`);
