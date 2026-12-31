import { Datasworn } from "@datasworn-community/core";
import { License } from "types/Datasworn";

/**
 * The source homebrew and hand-written content is filed under, shared
 * by the homebrew converters and the ruleset hand editors so a record
 * built either way carries the same attribution (#1298).
 */
export const DEFAULT_SOURCE = {
  title: "Homebrew Content",
  authors: [],
  date: "2000-01-01",
  url: "",
  license: License.None,
} satisfies Datasworn.SourceInfo;
