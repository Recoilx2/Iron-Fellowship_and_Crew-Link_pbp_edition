import { readFileSync } from "node:fs";

import Ajv from "ajv";
import { describe, expect, it } from "vitest";

const readDoc = (name: string) =>
  readFileSync(new URL(`../../../docs/${name}`, import.meta.url), "utf8");

const schema = JSON.parse(readDoc("adventure-package.schema.json"));

const docExample = () => {
  const doc = readDoc("adventure-package.md");
  const section14 = doc.split("## 14.")[1];
  const match = section14.match(/```json\n([\s\S]*?)\n```/);
  if (!match) {
    throw new Error("Section 14 example JSON block not found");
  }
  return JSON.parse(match[1]);
};

describe("adventure package schema", () => {
  const validate = new Ajv({ allErrors: true }).compile(schema);

  it("matches the schema reproduced in section 15 of the doc", () => {
    const doc = readDoc("adventure-package.md");
    const section15 = doc.split("## 15.")[1].split("## 16.")[0];
    const match = section15.match(/```json\n([\s\S]*?)\n```/);
    if (!match) {
      throw new Error("Section 15 schema JSON block not found");
    }
    expect(JSON.parse(match[1])).toEqual(schema);
  });

  it("accepts the doc's section 14 example", () => {
    expect(validate(docExample())).toBe(true);
  });

  it("refuses an unknown field and accepts an x- field", () => {
    const base = {
      format: "adventure-package",
      formatVersion: 1,
      adventure: { name: "X" },
    };

    expect(validate({ ...base, stake: 1 })).toBe(false);
    expect(validate({ ...base, "x-note": 1 })).toBe(true);

    const nested = { ...base, adventure: { name: "X" } };
    expect(validate({ ...nested, adventure: { name: "X", stake: 1 } })).toBe(
      false,
    );
    expect(
      validate({ ...nested, adventure: { name: "X", "x-note": 1 } }),
    ).toBe(true);
  });

  it("refuses formatVersion 2", () => {
    expect(
      validate({
        format: "adventure-package",
        formatVersion: 2,
        adventure: { name: "X" },
      }),
    ).toBe(false);
  });
});
