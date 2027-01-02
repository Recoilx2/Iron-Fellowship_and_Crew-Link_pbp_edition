import { describe, expect, it } from "vitest";
import {
  ADVANCEMENT_MAX_FROM,
  advancementProblems,
  assetIdsOf,
  collectionItems,
  normalizeAdvancement,
  requiredCount,
  type AdvancementPath,
} from "./advancement";
import { RULESET_SETTINGS } from "./rulesetChanges";

// Seam under test (#1389, task 4): the advancement setting's pure rules.
// `advancementProblems` lists every problem with its path; `normalizeAdvancement`
// reads a stored value leniently for play. Asset ids are invented.

const scout = "asset:trail_craft/path/scout";
const ranger = "asset:trail_craft/path/ranger";
const pathfinder = "asset:trail_craft/path/pathfinder";
const warden = "asset:trail_craft/path/warden";
const known = new Set([scout, ranger, pathfinder, warden]);

const good: AdvancementPath[] = [
  { asset: ranger, from: [scout], xp: 3 },
  { asset: pathfinder, from: [scout, ranger], count: 2, xp: 5 },
  { asset: warden, from: [ranger, pathfinder], xp: 8 },
];

function problems(value: unknown, path?: string): string[] {
  return advancementProblems(value, known, path);
}

describe("the advancement setting", () => {
  it("is registered as an array setting that defaults to no paths", () => {
    const definition = RULESET_SETTINGS.find(
      (setting) => setting.name === "advancement",
    );
    expect(definition?.type).toBe("array");
    expect(definition?.default).toEqual([]);
  });

  it("reads a count of 1 when a path has none", () => {
    expect(requiredCount({})).toBe(1);
    expect(requiredCount({ count: 3 })).toBe(3);
  });
});

describe("advancementProblems", () => {
  it("finds nothing wrong with sound paths, an empty list, or the limits themselves", () => {
    expect(problems(good)).toEqual([]);
    expect(problems([])).toEqual([]);
    const many = Array.from({ length: ADVANCEMENT_MAX_FROM }, (_, n) => `asset:x/${n}`);
    expect(
      advancementProblems(
        [{ asset: warden, from: many, count: ADVANCEMENT_MAX_FROM, xp: 100 }],
        new Set([warden, ...many]),
      ),
    ).toEqual([]);
    expect(problems([{ asset: ranger, from: [scout], xp: 0 }])).toEqual([]);
  });

  it("refuses a value that is not a list, naming the setting", () => {
    expect(problems("ranger")).toEqual([
      "settings.advancement: must be a list of advancement paths",
    ]);
    expect(problems({ asset: ranger }, "x-mechanics")).toEqual([
      "x-mechanics.advancement: must be a list of advancement paths",
    ]);
  });

  it("names the file's own settings path: settings, or x-mechanics in a bare file", () => {
    const bad = [{ asset: "asset:missing", from: [scout], xp: 1 }];
    expect(problems(bad)).toEqual([
      'settings.advancement[0].asset: unknown asset "asset:missing"',
    ]);
    expect(problems(bad, "x-mechanics")).toEqual([
      'x-mechanics.advancement[0].asset: unknown asset "asset:missing"',
    ]);
  });

  it("refuses an entry that is not an object", () => {
    expect(problems([good[0], "ranger", null, [scout]])).toEqual([
      "settings.advancement[1]: must be an object with asset, from, count and xp",
      "settings.advancement[2]: must be an object with asset, from, count and xp",
      "settings.advancement[3]: must be an object with asset, from, count and xp",
    ]);
  });

  it("refuses an asset that does not exist, or is not an id", () => {
    expect(
      problems([
        { asset: "asset:trail_craft/path/missing", from: [scout], xp: 1 },
        { asset: 4, from: [scout], xp: 1 },
        { from: [scout], xp: 1 },
        { asset: "  ", from: [scout], xp: 1 },
      ]),
    ).toEqual([
      'settings.advancement[0].asset: unknown asset "asset:trail_craft/path/missing"',
      "settings.advancement[1].asset: must be an asset id",
      "settings.advancement[2].asset: must be an asset id",
      "settings.advancement[3].asset: must be an asset id",
    ]);
  });

  it("refuses a from asset that does not exist, naming its place in the list", () => {
    expect(
      problems([
        good[0],
        { asset: pathfinder, from: [scout, "asset:trail_craft/path/gone", 7], xp: 5 },
      ]),
    ).toEqual([
      'settings.advancement[1].from[1]: unknown asset "asset:trail_craft/path/gone"',
      "settings.advancement[1].from[2]: must be an asset id",
    ]);
  });

  it("refuses a from that is missing, not a list, empty, or over 50", () => {
    const tooMany = Array.from({ length: ADVANCEMENT_MAX_FROM + 1 }, (_, n) => `asset:x/${n}`);
    expect(
      advancementProblems(
        [
          { asset: ranger, xp: 1 },
          { asset: ranger, from: scout, xp: 1 },
          { asset: warden, from: [], xp: 1 },
          { asset: pathfinder, from: tooMany, xp: 1 },
        ],
        new Set([ranger, warden, pathfinder, ...tooMany]),
      ).filter((line) => !line.includes("already advanced")),
    ).toEqual([
      "settings.advancement[0].from: must be a list of asset ids",
      "settings.advancement[1].from: must be a list of asset ids",
      "settings.advancement[2].from: must list 1 to 50 assets, found 0",
      "settings.advancement[3].from: must list 1 to 50 assets, found 51",
    ]);
  });

  it("refuses an entry that lists its own asset in from", () => {
    expect(
      problems([{ asset: ranger, from: [scout, ranger], xp: 3 }]),
    ).toEqual([
      "settings.advancement[0].from[1]: an asset cannot advance from itself",
    ]);
  });

  it("refuses a from list with a duplicate, naming the first place it appears", () => {
    expect(
      problems([{ asset: warden, from: [scout, ranger, scout], xp: 3 }]),
    ).toEqual(["settings.advancement[0].from[2]: duplicate of from[0]"]);
  });

  it("refuses two entries with the same asset, naming the first", () => {
    expect(
      problems([
        { asset: ranger, from: [scout], xp: 3 },
        { asset: warden, from: [scout], xp: 3 },
        { asset: ranger, from: [warden], xp: 4 },
      ]),
    ).toEqual([
      'settings.advancement[2].asset: "asset:trail_craft/path/ranger" is already advanced into by settings.advancement[0]',
    ]);
  });

  it("refuses a count that is not a whole number from 1 to the length of from", () => {
    const entry = (count: unknown) => [
      { asset: pathfinder, from: [scout, ranger], count, xp: 1 },
    ];
    for (const count of [0, 3, -1, 1.5, "2", null, Number.NaN]) {
      expect(problems(entry(count)), JSON.stringify(count)).toEqual([
        "settings.advancement[0].count: must be a whole number from 1 to 2",
      ]);
    }
    expect(problems(entry(1))).toEqual([]);
    expect(problems(entry(2))).toEqual([]);
    expect(problems(entry(undefined))).toEqual([]);
  });

  it("refuses an xp that is missing, or not a whole number from 0 to 100", () => {
    const entry = (xp: unknown) => [{ asset: ranger, from: [scout], xp }];
    for (const xp of [-1, 101, 2.5, "3", null, Number.POSITIVE_INFINITY]) {
      expect(problems(entry(xp)), String(xp)).toEqual([
        "settings.advancement[0].xp: must be a whole number from 0 to 100",
      ]);
    }
    expect(problems([{ asset: ranger, from: [scout] }])).toEqual([
      "settings.advancement[0].xp: is required",
    ]);
    expect(problems(entry(0))).toEqual([]);
    expect(problems(entry(100))).toEqual([]);
  });

  it("refuses unknown keys inside an entry", () => {
    expect(
      problems([{ asset: ranger, from: [scout], xp: 3, cost: 3, note: "x" }]),
    ).toEqual([
      "settings.advancement[0].cost: unknown key (an entry has asset, from, count and xp)",
      "settings.advancement[0].note: unknown key (an entry has asset, from, count and xp)",
    ]);
  });

  it("refuses an asset that can never be unlocked: two assets that each need the other", () => {
    expect(
      problems([
        { asset: warden, from: [scout], xp: 3 },
        { asset: ranger, from: [pathfinder], xp: 3 },
        { asset: pathfinder, from: [ranger], xp: 3 },
      ]),
    ).toEqual([
      'settings.advancement[1]: "asset:trail_craft/path/ranger" can never be unlocked: it needs 1 of its from assets, but only 0 can ever be unlocked (these never can: "asset:trail_craft/path/pathfinder")',
      'settings.advancement[2]: "asset:trail_craft/path/pathfinder" can never be unlocked: it needs 1 of its from assets, but only 0 can ever be unlocked (these never can: "asset:trail_craft/path/ranger")',
    ]);
  });

  it("refuses a longer loop, and a loop that needs all of its sources, each entry once, naming what is stuck", () => {
    const more = new Set([...known, "asset:x/a", "asset:x/b"]);
    expect(
      advancementProblems(
        [
          { asset: ranger, from: [scout, warden], count: 2, xp: 1 },
          { asset: warden, from: [pathfinder], xp: 1 },
          { asset: pathfinder, from: [ranger], xp: 1 },
          { asset: "asset:x/a", from: ["asset:x/b"], xp: 1 },
          { asset: "asset:x/b", from: ["asset:x/a", scout], count: 2, xp: 1 },
        ],
        more,
      ),
    ).toEqual([
      'settings.advancement[0]: "asset:trail_craft/path/ranger" can never be unlocked: it needs 2 of its from assets, but only 1 can ever be unlocked (these never can: "asset:trail_craft/path/warden")',
      'settings.advancement[1]: "asset:trail_craft/path/warden" can never be unlocked: it needs 1 of its from assets, but only 0 can ever be unlocked (these never can: "asset:trail_craft/path/pathfinder")',
      'settings.advancement[2]: "asset:trail_craft/path/pathfinder" can never be unlocked: it needs 1 of its from assets, but only 0 can ever be unlocked (these never can: "asset:trail_craft/path/ranger")',
      'settings.advancement[3]: "asset:x/a" can never be unlocked: it needs 1 of its from assets, but only 0 can ever be unlocked (these never can: "asset:x/b")',
      'settings.advancement[4]: "asset:x/b" can never be unlocked: it needs 2 of its from assets, but only 1 can ever be unlocked (these never can: "asset:x/a")',
    ]);
  });

  it("passes a loop that has another way in: ranger from scout or pathfinder, pathfinder from ranger", () => {
    expect(
      problems([
        { asset: ranger, from: [scout, pathfinder], xp: 3 },
        { asset: pathfinder, from: [ranger], xp: 3 },
      ]),
    ).toEqual([]);
    // Needing two of the three still passes when two are reachable from outside the loop.
    expect(
      problems([
        { asset: ranger, from: [scout, warden, pathfinder], count: 2, xp: 3 },
        { asset: pathfinder, from: [ranger], xp: 3 },
      ]),
    ).toEqual([]);
    // Count 2 of a loop's two sources, one of which needs the asset itself, does not.
    expect(
      problems([
        { asset: ranger, from: [scout, pathfinder], count: 2, xp: 3 },
        { asset: pathfinder, from: [ranger], xp: 3 },
      ]),
    ).toHaveLength(2);
  });

  it("does not call a chain or a shared source a problem", () => {
    expect(
      problems([
        { asset: ranger, from: [scout], xp: 1 },
        { asset: pathfinder, from: [ranger, scout], xp: 1 },
        { asset: warden, from: [pathfinder, ranger], xp: 1 },
      ]),
    ).toEqual([]);
  });

  it("does not report an unreachable asset a second time for a problem the entry already has", () => {
    expect(
      problems([{ asset: ranger, from: [ranger, ranger], xp: 3 }]),
    ).toEqual([
      "settings.advancement[0].from[0]: an asset cannot advance from itself",
      "settings.advancement[0].from[1]: an asset cannot advance from itself",
      "settings.advancement[0].from[1]: duplicate of from[0]",
    ]);
  });

  it("accepts null as no paths, as the read path does, but no other value that is not a list", () => {
    expect(problems(null)).toEqual([]);
    for (const value of [undefined, 0, false, "ranger", {}]) {
      expect(problems(value), String(value)).toEqual([
        "settings.advancement: must be a list of advancement paths",
      ]);
    }
  });

  it("finds a long loop in linear time, reporting the first 200 problems and then how many more", () => {
    const ids = Array.from({ length: 20000 }, (_, n) => `asset:x/${n}`);
    const entries = ids.map((id, n) => ({
      asset: id,
      from: [ids[(n + 1) % ids.length]],
      xp: 1,
    }));
    const started = Date.now();
    const found = advancementProblems(entries, new Set(ids));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(found).toHaveLength(201);
    expect(found[0]).toContain("settings.advancement[0]:");
    expect(found[0]).toContain("can never be unlocked");
    expect(found[200]).toBe("settings.advancement: and 19800 more problems");
  });

  it("reads a from of 100,000 ids quickly: it is reported once and only the first 50 are read", () => {
    const ids = Array.from({ length: 100000 }, (_, n) => `asset:x/${n}`);
    const started = Date.now();
    const found = advancementProblems(
      [{ asset: ranger, from: ids, count: 60, xp: 1 }],
      new Set([ranger, ...ids]),
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(found).toEqual([
      "settings.advancement[0].from: must list 1 to 50 assets, found 100000",
      "settings.advancement[0].count: must be a whole number from 1 to 50",
    ]);

    // Duplicates past the 50th are not looked for; those within the first 50 are.
    const padded = [...ids.slice(0, 49), ids[0], ...ids.slice(49)];
    expect(
      advancementProblems(
        [{ asset: ranger, from: padded, xp: 1 }],
        new Set([ranger, ...ids]),
      ),
    ).toEqual([
      "settings.advancement[0].from: must list 1 to 50 assets, found 100001",
      "settings.advancement[0].from[49]: duplicate of from[0]",
    ]);
  });

  it("reads many entries, each with a full from, in linear time", () => {
    const sources = Array.from({ length: 50 }, (_, n) => `asset:s/${n}`);
    const entries = Array.from({ length: 5000 }, (_, n) => ({
      asset: `asset:x/${n}`,
      from: sources,
      count: 25,
      xp: 1,
    }));
    const started = Date.now();
    expect(
      advancementProblems(
        entries,
        new Set([...sources, ...entries.map((entry) => entry.asset)]),
      ),
    ).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("lists every problem in entry order, unreachable assets last", () => {
    expect(
      problems([
        { asset: ranger, from: [pathfinder], xp: 1 },
        { asset: pathfinder, from: [ranger, ranger], count: 9, xp: 500 },
        { asset: warden, from: [warden, scout], xp: 1 },
        { asset: scout, from: [ranger], xp: 1 },
        { asset: "asset:trail_craft/path/ghost", from: [scout], xp: 1 },
      ]),
    ).toEqual([
      "settings.advancement[1].from[1]: duplicate of from[0]",
      "settings.advancement[1].count: must be a whole number from 1 to 2",
      "settings.advancement[1].xp: must be a whole number from 0 to 100",
      "settings.advancement[2].from[0]: an asset cannot advance from itself",
      'settings.advancement[4].asset: unknown asset "asset:trail_craft/path/ghost"',
    ]);
  });
});

describe("normalizeAdvancement", () => {
  it("returns sound paths as they are, keeping order and leaving count absent when it was", () => {
    expect(normalizeAdvancement(good)).toEqual(good);
    expect(normalizeAdvancement(good)[0]).not.toHaveProperty("count");
  });

  it("reads anything but a list as no paths", () => {
    for (const stored of [undefined, null, "ranger", 3, { asset: ranger }]) {
      expect(normalizeAdvancement(stored)).toEqual([]);
    }
  });

  it("leaves out an entry with a problem of its own, and a later entry for the same asset", () => {
    expect(
      normalizeAdvancement([
        good[0],
        { asset: warden, from: [], xp: 1 },
        { asset: warden, from: [warden], xp: 1 },
        { asset: pathfinder, from: [scout], count: 2, xp: 1 },
        { asset: pathfinder, from: [scout, scout], xp: 1 },
        { asset: pathfinder, from: [scout], xp: 101 },
        "ranger",
        { asset: ranger, from: [warden], xp: 9 },
        good[1],
      ]),
    ).toEqual([good[0], good[1]]);
  });

  it("drops unknown keys without dropping the entry, and copies from", () => {
    const stored = [{ asset: ranger, from: [scout], xp: 3, cost: 3 }];
    const [read] = normalizeAdvancement(stored);
    expect(read).toEqual({ asset: ranger, from: [scout], xp: 3 });
    read.from.push(warden);
    expect(stored[0].from).toEqual([scout]);
  });
});

describe("reading a package's assets", () => {
  const item = (_id: string) => ({ _id, type: "asset" });

  it("lists the assets of every collection, nested collections included, in document order", () => {
    const content = {
      assets: {
        first: {
          contents: { a: item("asset:t/first/a"), b: item("asset:t/first/b") },
          collections: {
            inner: {
              contents: { c: item("asset:t/first/inner/c") },
              collections: {
                deep: { contents: { d: item("asset:t/first/inner/deep/d") } },
              },
            },
          },
        },
        second: { contents: { e: item("asset:t/second/e") } },
      },
    };
    expect([...assetIdsOf(content)]).toEqual([
      "asset:t/first/a",
      "asset:t/first/b",
      "asset:t/first/inner/c",
      "asset:t/first/inner/deep/d",
      "asset:t/second/e",
    ]);
    expect(collectionItems(content.assets)).toHaveLength(5);
  });

  it("reads anything not shaped like a package as holding no assets", () => {
    for (const content of [null, "x", [], {}, { assets: 3 }, { assets: { a: 1 } }]) {
      expect(assetIdsOf(content).size, JSON.stringify(content)).toBe(0);
    }
    expect(collectionItems({ a: { contents: { b: 1, c: null } } })).toEqual([]);
  });
});
