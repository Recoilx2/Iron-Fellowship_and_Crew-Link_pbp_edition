/**
 * Tests for the builder real-model probe (ticket #327).
 *
 * Seam: the probe's own entry point, `runBuilderProbe`, with the model
 * call at the fetch boundary — the stand-in by default, and an injected
 * fake "real endpoint" when the paid switch is on, so no test here ever
 * calls a real model. What this catches: the probe drives the builder
 * handler end to end (ticked document read in pieces, a checked
 * `propose_change` oracle-table proposal back), and the real endpoint
 * is touched only when `PAID_RUN` is set.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runBuilderProbe } from "./probe";

const EXPECTED_WEATHER_ROWS = [
  "Clear skies and a light breeze",
  "Low cloud over the harbour",
  "Rain squalls sweeping in from the sea",
  "Fog banks rolling over the headland",
  "A bright, cold wind off the water",
  "Storm waves breaking over the pier",
];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("builder probe stand-in run (#327)", () => {
  it("passes against the stand-in model and proposes the fixture document's table as an oracle table", async () => {
    vi.stubEnv("PAID_RUN", "");
    const result = await runBuilderProbe();

    expect(result.mode).toBe("stand-in");
    expect(result.model).toBe("stand-in-model");
    expect(result.proposal).toMatchObject({
      kind: "oracle-table",
      operation: "add",
      targetId: "oracle_rollable:invented/action/coastal-weather",
      parentId: "oracle_collection:invented/action",
    });
    const object = result.proposal.object as {
      name?: unknown;
      dice?: unknown;
      rows?: Array<{ roll?: unknown; text?: unknown }>;
    };
    expect(object.name).toBe("Coastal weather");
    expect(object.dice).toBe("1d6");
    expect(object.rows?.map((row) => row.text)).toEqual(
      EXPECTED_WEATHER_ROWS,
    );
    expect(object.rows?.map((row) => row.roll)).toEqual([
      { min: 1, max: 1 },
      { min: 2, max: 2 },
      { min: 3, max: 3 },
      { min: 4, max: 4 },
      { min: 5, max: 5 },
      { min: 6, max: 6 },
    ]);
    // The stand-in reports token use, and the probe captures it.
    expect(result.usageReports).toEqual([
      expect.objectContaining({ total_tokens: expect.any(Number) }),
      expect.objectContaining({ total_tokens: expect.any(Number) }),
    ]);
    expect(result.usageTotals.total_tokens).toBeGreaterThan(0);
  });

  it("never calls the real endpoint without the paid switch", async () => {
    vi.stubEnv("PAID_RUN", "");
    const realFetch = vi.fn(async () => {
      throw new Error("the real endpoint must not be called");
    });

    const result = await runBuilderProbe({
      realFetch,
      env: {
        endpoint: "https://real.example",
        apiKey: "probe-test-key",
      },
    });

    expect(result.mode).toBe("stand-in");
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("calls the configured endpoint only when PAID_RUN is set, and prints its reported token use", async () => {
    vi.stubEnv("PAID_RUN", "1");
    const calls: string[] = [];
    const oracleTable = {
      _id: "oracle_rollable:invented/action/coastal-weather",
      type: "oracle_rollable",
      oracle_type: "table_text",
      name: "Coastal weather",
      dice: "1d6",
      rows: EXPECTED_WEATHER_ROWS.map((text, index) => ({
        _id: `oracle_rollable:invented/action/coastal-weather.${index}`,
        roll: { min: index + 1, max: index + 1 },
        text,
      })),
    };
    const change = {
      kind: "oracle-table",
      operation: "add",
      targetId: oracleTable._id,
      parentId: "oracle_collection:invented/action",
      object: oracleTable,
    };
    // A fake real endpoint: the boundary a paid run's fetch would cross,
    // answering the models list and one chat-completions stream that
    // proposes the oracle table and reports its token use.
    const realFetch = vi.fn(async (input: string | URL | Request) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      calls.push(url);
      if (url.endsWith("/models")) {
        return Response.json({
          data: [{ id: "real-test-model", context_length: 8192 }],
        });
      }
      if (url.endsWith("/chat/completions")) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: "call-real-0",
                            type: "function",
                            function: {
                              name: "propose_change",
                              arguments: JSON.stringify(change),
                            },
                          },
                        ],
                      },
                    },
                  ],
                })}\n\n`,
              ),
            );
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  choices: [],
                  usage: {
                    prompt_tokens: 40,
                    completion_tokens: 25,
                    total_tokens: 65,
                  },
                })}\n\n`,
              ),
            );
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          },
        });
        return new Response(stream, {
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await runBuilderProbe({
      realFetch,
      env: {
        endpoint: "https://real.example",
        apiKey: "probe-test-key",
      },
    });

    expect(result.mode).toBe("real");
    expect(result.model).toBe("real-test-model");
    expect(result.proposal).toMatchObject({ kind: "oracle-table" });
    expect(result.usageReports).toEqual([
      { prompt_tokens: 40, completion_tokens: 25, total_tokens: 65 },
    ]);
    expect(result.usageTotals).toEqual({
      prompt_tokens: 40,
      completion_tokens: 25,
      total_tokens: 65,
    });
    expect(calls).toEqual([
      "https://real.example/models",
      "https://real.example/chat/completions",
    ]);
  });

  it("passes as a plain node script without PAID_RUN", () => {
    const env = { ...process.env };
    delete env.PAID_RUN;
    const output = execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("./probe.ts", import.meta.url)),
      ],
      { encoding: "utf8", env, timeout: 20000 },
    );
    expect(output).toContain("Builder probe (stand-in): PASS");
    expect(output).toContain('"kind":"oracle-table"');
    expect(output).toContain("Token use reported by the endpoint:");
  }, 30000);

  it("checks in a fixture document whose licence is noted", () => {
    const fixture = readFileSync(
      new URL(
        "./probe-fixtures/ruleset/weather-table.md",
        import.meta.url,
      ),
      "utf8",
    );
    expect(fixture).toMatch(/licence/i);
    for (const row of EXPECTED_WEATHER_ROWS) {
      expect(fixture).toContain(row);
    }
  });
});
