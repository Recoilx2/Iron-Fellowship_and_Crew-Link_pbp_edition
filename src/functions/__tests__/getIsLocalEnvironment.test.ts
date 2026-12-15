import { afterEach, describe, expect, it } from "vitest";
import { getIsLocalEnvironment } from "functions/getIsLocalEnvironment";

const LOCATION_KEY = "location";

function setHostname(hostname: string) {
  (globalThis as Record<string, unknown>)[LOCATION_KEY] = { hostname };
}

describe("getIsLocalEnvironment", () => {
  const realLocation = globalThis[LOCATION_KEY as keyof typeof globalThis];

  afterEach(() => {
    if (realLocation === undefined) {
      delete (globalThis as Record<string, unknown>)[LOCATION_KEY];
    } else {
      (globalThis as Record<string, unknown>)[LOCATION_KEY] = realLocation;
    }
  });

  it("is local only on localhost", () => {
    setHostname("localhost");
    expect(getIsLocalEnvironment()).toBe(true);

    setHostname("iron-fellowship.scottbenton.dev");
    expect(getIsLocalEnvironment()).toBe(false);
  });

  it("is not local where there is no location", () => {
    delete (globalThis as Record<string, unknown>)[LOCATION_KEY];

    expect(getIsLocalEnvironment()).toBe(false);
  });
});
