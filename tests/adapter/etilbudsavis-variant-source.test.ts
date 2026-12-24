import { describe, expect, it } from "vitest";
import { EtilbudsavisVariantSource } from "../../src/server/ingestion/etilbudsavis-variant-source.js";

const API_KEY = "test-key-not-real";

interface SentRequest {
  url: string;
  init: RequestInit;
  keys: string[];
}

/** The Offer id in one base64 data key, as the app API reads it. */
function offerIdOf(key: string): string {
  const [dataKey, params] = JSON.parse(
    Buffer.from(key, "base64").toString("utf8"),
  ) as [string, { publicId: string }];
  expect(dataKey).toBe("offerProducts");
  return params.publicId;
}

function ndjson(lines: readonly unknown[]): Response {
  return new Response(lines.map((line) => JSON.stringify(line)).join("\n"), {
    status: 200,
  });
}

function success(key: string, value: unknown = []) {
  return { key, status: "success", value };
}

/** An injected `fetch` that records each request and answers with `answer`. */
function fakeApi(
  answer: (keys: string[], requestNumber: number) => Response | Promise<Response>,
) {
  const requests: SentRequest[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const { data } = JSON.parse(String(init?.body)) as { data: string[] };
    requests.push({ url: String(input), init: init!, keys: data });
    return answer(data, requests.length);
  };
  return { requests, fetchImpl };
}

function createSource(fetchImpl: typeof fetch, timeoutMs?: number) {
  return new EtilbudsavisVariantSource({
    apiKey: API_KEY,
    fetch: fetchImpl,
    timeoutMs,
  });
}

function offerIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `offer-${i + 1}`);
}

describe("EtilbudsavisVariantSource (adapter seam)", () => {
  it("asks for offerProducts per Offer id as base64 JSON keys and reads name, size and unit", async () => {
    const { requests, fetchImpl } = fakeApi((keys) =>
      ndjson([
        success(keys[0]!, [
          {
            name: "PISKEFLØDE 36%",
            unitSize: 0.5,
            unitSymbol: "liter",
            image: "https://example.test/product-abc.webp",
          },
          { name: "SØDMÆLK 3,5%", unitSize: null, unitSymbol: null },
        ]),
      ]),
    );

    const answers = await createSource(fetchImpl).fetchVariants(["uDG80yLmL"]);

    expect(requests).toHaveLength(1);
    const { url, init, keys } = requests[0]!;
    expect(url).toBe("https://etilbudsavis.tjek.com/");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("x-api-key")).toBe(API_KEY);
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(decodeURIComponent(headers.get("x-location")!))).toEqual({
      country: "DK",
      geohash: "u3buv",
      source: "manual",
    });
    // base64 of ["offerProducts",{"publicId":"uDG80yLmL"}]
    expect(keys).toEqual([
      "WyJvZmZlclByb2R1Y3RzIix7InB1YmxpY0lkIjoidURHODB5TG1MIn1d",
    ]);
    expect(answers.get("uDG80yLmL")).toEqual({
      status: "read",
      variants: [
        {
          name: "PISKEFLØDE 36%",
          size: 0.5,
          unit: "liter",
          imageUrl: "https://example.test/product-abc.webp",
        },
        { name: "SØDMÆLK 3,5%", size: null, unit: null, imageUrl: null },
      ],
    });
  });

  it("trims valid https image URLs and stores missing, empty, non-https or non-string images as null", async () => {
    const { fetchImpl } = fakeApi((keys) =>
      ndjson([
        success(keys[0]!, [
          { name: "Trimmet", unitSize: 1, unitSymbol: "liter", image: "  https://cdn.example.test/a.webp  " },
          { name: "HTTP", unitSize: 1, unitSymbol: "liter", image: "http://cdn.example.test/b.webp" },
          { name: "Tom", unitSize: 1, unitSymbol: "liter", image: "   " },
          { name: "Null", unitSize: 1, unitSymbol: "liter", image: null },
          { name: "Tal", unitSize: 1, unitSymbol: "liter", image: 42 },
          { name: "Ugyldig", unitSize: 1, unitSymbol: "liter", image: "javascript:alert(1)" },
          { name: "Uden", unitSize: 1, unitSymbol: "liter" },
        ]),
      ]),
    );

    const answers = await createSource(fetchImpl).fetchVariants(["offer-1"]);

    expect(answers.get("offer-1")).toEqual({
      status: "read",
      variants: [
        { name: "Trimmet", size: 1, unit: "liter", imageUrl: "https://cdn.example.test/a.webp" },
        { name: "HTTP", size: 1, unit: "liter", imageUrl: null },
        { name: "Tom", size: 1, unit: "liter", imageUrl: null },
        { name: "Null", size: 1, unit: "liter", imageUrl: null },
        { name: "Tal", size: 1, unit: "liter", imageUrl: null },
        { name: "Ugyldig", size: 1, unit: "liter", imageUrl: null },
        { name: "Uden", size: 1, unit: "liter", imageUrl: null },
      ],
    });
  });

  it("sends at most 50 keys per request and each Offer id once", async () => {
    const { requests, fetchImpl } = fakeApi((keys) =>
      ndjson(keys.map((key) => success(key))),
    );

    const ids = offerIds(120);
    const answers = await createSource(fetchImpl).fetchVariants([
      ...ids,
      "offer-1",
    ]);

    expect(requests.map((r) => r.keys.length)).toEqual([50, 50, 20]);
    expect(requests.flatMap((r) => r.keys).map(offerIdOf)).toEqual(ids);
    expect([...answers.keys()].sort()).toEqual([...ids].sort());
    expect(answers.get("offer-120")).toEqual({ status: "read", variants: [] });
  });

  it("sends no request without Offer ids", async () => {
    const { requests, fetchImpl } = fakeApi(() => ndjson([]));

    expect((await createSource(fetchImpl).fetchVariants([])).size).toBe(0);
    expect(requests).toHaveLength(0);
  });

  it("matches answers by key when they come in another order than asked", async () => {
    const { fetchImpl } = fakeApi((keys) =>
      ndjson(
        [...keys]
          .reverse()
          .map((key) =>
            success(key, [
              { name: `Vare ${offerIdOf(key)}`, unitSize: 200, unitSymbol: "gram" },
            ]),
          ),
      ),
    );

    const answers = await createSource(fetchImpl).fetchVariants(offerIds(3));

    for (const id of offerIds(3)) {
      expect(answers.get(id)).toEqual({
        status: "read",
        variants: [{ name: `Vare ${id}`, size: 200, unit: "gram", imageUrl: null }],
      });
    }
  });

  it("reads a size in an unknown unit, or without a unit, as no size", async () => {
    const { fetchImpl } = fakeApi((keys) =>
      ndjson([
        success(keys[0]!, [
          { name: "Vitamin D", unitSize: 5, unitSymbol: "milligram" },
          { name: "Uden enhed", unitSize: 5 },
          { name: "Uden størrelse", unitSymbol: "gram" },
          { name: "Nul", unitSize: 0, unitSymbol: "gram" },
        ]),
      ]),
    );

    const answers = await createSource(fetchImpl).fetchVariants(["offer-1"]);

    expect(answers.get("offer-1")).toEqual({
      status: "read",
      variants: ["Vitamin D", "Uden enhed", "Uden størrelse", "Nul"].map(
        (name) => ({ name, size: null, unit: null, imageUrl: null }),
      ),
    });
  });

  it("reports only the affected Offers as unavailable when a key fails, is left out or has an unknown format", async () => {
    const { requests, fetchImpl } = fakeApi((keys) =>
      ndjson(
        keys.flatMap((key): unknown[] => {
          switch (offerIdOf(key)) {
            case "offer-1":
              return [{ key, status: "error", error: "not found" }];
            case "offer-2":
              return [];
            case "offer-3":
              return [success(key, { products: [] })];
            case "offer-4":
              return [success(key, [{ title: "Omdøbt felt" }])];
            default:
              return [success(key)];
          }
        }),
      ),
    );

    const answers = await createSource(fetchImpl).fetchVariants(offerIds(60));

    expect(requests).toHaveLength(2);
    for (const id of offerIds(4)) {
      expect(answers.get(id)).toEqual({
        status: "unavailable",
        cause: expect.any(String),
      });
    }
    expect(answers.get("offer-5")).toEqual({ status: "read", variants: [] });
    expect(answers.get("offer-60")).toEqual({ status: "read", variants: [] });
  });

  /** Asks for three batches where the second fails, and checks what is left. */
  async function expectStopAfterSecondRequest(
    failSecond: (keys: string[]) => Response | Promise<Response>,
    cause: RegExp,
    timeoutMs?: number,
  ) {
    const { requests, fetchImpl } = fakeApi((keys, requestNumber) =>
      requestNumber === 2
        ? failSecond(keys)
        : ndjson(keys.map((key) => success(key))),
    );

    const answers = await createSource(fetchImpl, timeoutMs).fetchVariants(
      offerIds(150),
    );

    expect(requests).toHaveLength(2);
    expect(answers.size).toBe(150);
    expect(answers.get("offer-50")).toEqual({ status: "read", variants: [] });
    for (const id of ["offer-100", "offer-101", "offer-150"]) {
      expect(answers.get(id)).toEqual({
        status: "unavailable",
        cause: expect.stringMatching(cause),
      });
    }
    expect(JSON.stringify([...answers])).not.toContain(API_KEY);
    return answers;
  }

  it("stops at an HTTP error without a retry, keeps earlier answers and does not repeat the response", async () => {
    await expectStopAfterSecondRequest(
      () => new Response(`invalid key ${API_KEY}`, { status: 403 }),
      /^HTTP 403$/,
    );
  });

  it("stops at a network error without the key in the cause", async () => {
    await expectStopAfterSecondRequest(() => {
      throw new TypeError(`"${API_KEY}" is an invalid header value`);
    }, /invalid header value/);
  });

  it("gives every request a timeout and stops when one times out", async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init!.signal!;
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    let requests = 0;
    const answers = await createSource((input, init) => {
      requests += 1;
      return hanging(input, init);
    }, 20).fetchVariants(offerIds(60));

    expect(requests).toBe(1);
    expect(answers.get("offer-60")).toEqual({
      status: "unavailable",
      cause: expect.stringMatching(/timeout/i),
    });
  });

  it("stops at malformed NDJSON but keeps the lines it could read", async () => {
    const answers = await expectStopAfterSecondRequest(
      (keys) =>
        new Response(`${JSON.stringify(success(keys[0]!))}\n{"key": "abc`, {
          status: 200,
        }),
      /NDJSON/,
    );

    expect(answers.get("offer-51")).toEqual({ status: "read", variants: [] });
    expect(answers.get("offer-52")).toMatchObject({ status: "unavailable" });
  });
});
