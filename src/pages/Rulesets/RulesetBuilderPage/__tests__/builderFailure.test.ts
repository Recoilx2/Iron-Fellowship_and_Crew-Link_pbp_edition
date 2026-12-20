/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuilderRequestError } from "api-calls/builder/builderClient";
import { toBuilderFailure } from "../builderFailure";

// Seam under test: the builder page's failure mapping. Anything thrown
// on a builder path becomes fixed client text for its server code plus
// the reference it was logged under; server or gateway wording never
// reaches the screen.
describe("toBuilderFailure", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the fixed text for the server's not-set-up code, keeping its reference", () => {
    const failure = toBuilderFailure(
      new BuilderRequestError("NOT_SET_UP", "The builder is not set up on this server.", {
        status: 503,
        ref: "ABC123",
      })
    );

    expect(failure).toEqual({
      code: "NOT_SET_UP",
      message: "The builder isn't set up on this server.",
      ref: "ABC123",
    });
  });

  it("tells only the creator they may use the builder", () => {
    const failure = toBuilderFailure(
      new BuilderRequestError("FORBIDDEN", "Only the creator may chat.", {
        status: 403,
        ref: "QQ1Q22",
      })
    );

    expect(failure.message).toBe(
      "Only this ruleset's creator can use the builder."
    );
    expect(failure.ref).toBe("QQ1Q22");
  });

  it("never shows the raw error text", () => {
    const failure = toBuilderFailure(
      new BuilderRequestError("UPSTREAM_ERROR", "connect ECONNREFUSED secret-host", {
        status: 502,
        ref: "ZZ9Q12",
      })
    );

    expect(failure.message).toBe("The builder request failed.");
    expect(failure.message).not.toContain("ECONNREFUSED");
    expect(failure.ref).toBe("ZZ9Q12");
  });

  it("maps any other failure to the generic text with a minted reference", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = toBuilderFailure(new Error("Failed to fetch"));

    expect(failure.code).toBe("UPSTREAM_ERROR");
    expect(failure.message).toBe("The builder request failed.");
    expect(failure.ref).toMatch(/^[A-Z0-9]{6}$/);
  });
});
