import { registerMountedPackages } from "./rulesets";

/**
 * The async start-up seam. Registration must finish before a page loads
 * its ruleset, so mounted packages are in the registries the store loads
 * from. Which ruleset a page plays is its campaign's or character's
 * choice (#296), so start-up names none: main.tsx awaits this, then
 * renders, and each play context loads its own ruleset explicitly.
 */
export async function bootstrapRules(): Promise<void> {
  await registerMountedPackages();
}
