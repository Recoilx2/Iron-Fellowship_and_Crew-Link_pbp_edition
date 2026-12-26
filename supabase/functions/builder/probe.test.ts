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

import { runBuilderProbe, runPlaysetProbe } from "./probe";
import { checkPlaysetProposalArguments } from "./proposals";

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

const EXPECTED_NPC_NAME = "Maren Cobalt";
const EXPECTED_NPC_VOICE =
  "Mind the tide-flags, love. She will carry you over, but she will not wait.";
const EXPECTED_LOCATION_NAME = "Harbour Steps";
const EXPECTED_MAP_FILENAME = "harbour-steps.png";

describe("builder playset probe stand-in run (#384)", () => {
  it("passes against the stand-in model with an NPC proposal from the ticked document and a location proposal from the ticked image", async () => {
    vi.stubEnv("PAID_RUN", "");
    const result = await runPlaysetProbe();

    expect(result.mode).toBe("stand-in");
    expect(result.model).toBe("stand-in-model");
    expect(result.npcProposal).toMatchObject({
      kind: "npc",
      name: EXPECTED_NPC_NAME,
      voice: EXPECTED_NPC_VOICE,
    });
    expect(result.locationProposal).toMatchObject({
      kind: "location",
      name: EXPECTED_LOCATION_NAME,
      mapBackgroundImageFilename: EXPECTED_MAP_FILENAME,
    });
    expect(result.proposals).toHaveLength(2);
    expect(result.usageReports.length).toBeGreaterThan(0);
    expect(result.usageTotals.total_tokens).toBeGreaterThan(0);
  });

  it("never calls the real endpoint without the paid switch", async () => {
    vi.stubEnv("PAID_RUN", "");
    const realFetch = vi.fn(async () => {
      throw new Error("the real endpoint must not be called");
    });

    const result = await runPlaysetProbe({
      realFetch,
      env: {
        endpoint: "https://real.example",
        apiKey: "probe-test-key",
      },
    });

    expect(result.mode).toBe("stand-in");
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("calls the configured endpoint only when PAID_RUN is set", async () => {
    vi.stubEnv("PAID_RUN", "1");
    const calls: string[] = [];
    const npc = {
      kind: "npc",
      name: EXPECTED_NPC_NAME,
      voice: EXPECTED_NPC_VOICE,
    };
    const location = {
      kind: "location",
      name: EXPECTED_LOCATION_NAME,
      mapBackgroundImageFilename: EXPECTED_MAP_FILENAME,
    };
    const encoder = new TextEncoder();
    const chunk = (payload: unknown): Uint8Array =>
      encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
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
          data: [{ id: "real-vision-model", context_length: 8192 }],
        });
      }
      if (url.endsWith("/chat/completions")) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              chunk({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call-real-npc",
                          type: "function",
                          function: {
                            name: "propose_playset_item",
                            arguments: JSON.stringify(npc),
                          },
                        },
                      ],
                    },
                  },
                ],
              }),
            );
            controller.enqueue(
              chunk({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 1,
                          id: "call-real-location",
                          type: "function",
                          function: {
                            name: "propose_playset_item",
                            arguments: JSON.stringify(location),
                          },
                        },
                      ],
                    },
                  },
                ],
              }),
            );
            controller.enqueue(
              chunk({
                choices: [],
                usage: {
                  prompt_tokens: 90,
                  completion_tokens: 40,
                  total_tokens: 130,
                },
              }),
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

    const result = await runPlaysetProbe({
      realFetch,
      env: {
        endpoint: "https://real.example",
        apiKey: "probe-test-key",
        imageModels: "real-vision-model",
      },
    });

    expect(result.mode).toBe("real");
    expect(result.model).toBe("real-vision-model");
    expect(result.npcProposal).toMatchObject({ kind: "npc" });
    expect(result.locationProposal).toMatchObject({ kind: "location" });
    expect(result.usageTotals).toEqual({
      prompt_tokens: 90,
      completion_tokens: 40,
      total_tokens: 130,
    });
    expect(calls).toEqual([
      "https://real.example/models",
      "https://real.example/chat/completions",
    ]);
  });

  it("passes as a plain node script with --playset and without PAID_RUN", () => {
    const env = { ...process.env };
    delete env.PAID_RUN;
    const output = execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("./probe.ts", import.meta.url)),
        "--playset",
      ],
      { encoding: "utf8", env, timeout: 20000 },
    );
    expect(output).toContain("Builder probe (playset, stand-in): PASS");
    expect(output).toContain('"kind":"npc"');
    expect(output).toContain('"kind":"location"');
    expect(output).toContain("Token use reported by the endpoint:");
  }, 30000);

  it("checks in playset fixtures whose licences are noted, beside a real PNG image", () => {
    const base = new URL("./probe-fixtures/playset/", import.meta.url);
    const document = readFileSync(new URL("npc.md", base), "utf8");
    expect(document).toMatch(/licence/i);
    expect(document).toContain(EXPECTED_NPC_NAME);
    expect(document).toContain(EXPECTED_NPC_VOICE);

    const imageLicence = readFileSync(
      new URL(`${EXPECTED_MAP_FILENAME}.licence.txt`, base),
      "utf8",
    );
    expect(imageLicence).toMatch(/licence/i);

    const image = readFileSync(new URL(EXPECTED_MAP_FILENAME, base));
    expect(Array.from(image.subarray(0, 8))).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
    expect(image.length).toBeGreaterThan(0);
  });
});

/** The checked-in paid-run fixture (`paid-run-693-proposals.json`). */
interface PaidRun693Fixture {
  source: {
    ticket: number;
    date: string;
    model: string;
    note: string;
  };
  npc: Record<string, unknown>;
  location: Record<string, unknown>;
}

describe("paid run #693's real-model playset proposals (#694)", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL(
        "./probe-fixtures/playset/paid-run-693-proposals.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as PaidRun693Fixture;

  it("notes the paid run and model the fixture came from", () => {
    expect(fixture.source.ticket).toBe(693);
    expect(fixture.source.date).toBe("2026-12-23");
    expect(fixture.source.model).toBe("~deepseek/deepseek-flash-latest");
    expect(fixture.source.note).toContain("npc.md");
    expect(fixture.source.note).toContain("harbour-steps.png");
    expect(fixture.source.note).toContain("CC0");
  });

  it("accepts the NPC proposal, voice and GM details included", () => {
    const checked = checkPlaysetProposalArguments(
      JSON.stringify(fixture.npc),
    );

    expect(checked.state).toBe("pending");
    if (checked.state !== "pending") {
      throw new Error(`expected a valid NPC proposal, got: ${checked.problem}`);
    }
    expect(checked.change).toEqual(fixture.npc);
    expect(checked.change.kind).toBe("npc");
    if (checked.change.kind !== "npc") {
      throw new Error("expected an npc proposal");
    }
    expect(checked.change.name).toBe("Maren Cobalt");
    expect(checked.change.voice).toBe(
      "Mind the tide-flags, love. She will carry you over, but she will not wait.",
    );
    expect(Object.keys(checked.change.gmDetails ?? {}).sort()).toEqual(
      [
        "activity",
        "descriptor",
        "disposition",
        "firstLook",
        "goal",
        "revealedAspect",
        "role",
      ].sort(),
    );
    expect(checked.change.gmDetails?.goal).toBe(
      "Ferry travellers across the drowned causeway at low water, and keep the tide-flags flying.",
    );
  });

  it("accepts the location proposal with harbour-steps.png as its map background", () => {
    const checked = checkPlaysetProposalArguments(
      JSON.stringify(fixture.location),
    );

    expect(checked.state).toBe("pending");
    if (checked.state !== "pending") {
      throw new Error(
        `expected a valid location proposal, got: ${checked.problem}`,
      );
    }
    expect(checked.change).toEqual(fixture.location);
    expect(checked.change.kind).toBe("location");
    if (checked.change.kind !== "location") {
      throw new Error("expected a location proposal");
    }
    expect(checked.change.name).toBe("The Harbour Steps");
    expect(checked.change.mapBackgroundImageFilename).toBe(
      "harbour-steps.png",
    );
    expect(Object.keys(checked.change.gmDetails ?? {}).sort()).toEqual(
      ["descriptor", "fields", "locationFeatures", "trouble"].sort(),
    );
    expect(
      Object.keys(checked.change.gmDetails?.fields ?? {}).sort(),
    ).toEqual(
      ["Mooring Rings", "The Lamp", "Tide-Flags", "Waterline"].sort(),
    );
  });
});
