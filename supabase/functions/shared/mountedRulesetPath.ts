/**
 * The one mount-path rule for a config-file (mounted) ruleset package
 * (#1237): only root-relative paths inside the mounted rulesets
 * directory are allowed, on the browser when it loads the manifest
 * (`src/data/mountedRulesets.ts`) and on the server when the GM
 * assistant fetches the same manifest's package
 * (`gm-assistant/rulesetContent.ts`), so a bad manifest cannot point
 * either side anywhere else. A synthetic base is enough to catch
 * absolute URLs, encoded traversal and other paths that would escape
 * the mount: every accepted path must survive URL parsing unchanged
 * and stay under the prefix.
 */

/** Where nginx serves a copy's read-only ruleset volume. */
export const MOUNTED_RULESETS_PATH = "/config/rulesets";

/**
 * The URL of one mounted package path, or an Error naming why the path
 * is refused: it must be a root-relative string under the mount, with
 * no traversal or URL syntax, and canonical — parsing it against a
 * synthetic same-origin base must leave it unchanged and inside the
 * mount.
 */
export function mountedPackageUrl(path: unknown): URL {
  if (typeof path !== "string") {
    throw new Error("package path must be a string");
  }
  if (!path.startsWith(`${MOUNTED_RULESETS_PATH}/`)) {
    throw new Error(
      `package path must start with ${MOUNTED_RULESETS_PATH}/`,
    );
  }
  if (/\\|\.\.|%|[?#]/.test(path)) {
    throw new Error(
      `package path must not contain traversal or URL syntax: ${path}`,
    );
  }

  const base = "http://site.invalid";
  let url: URL;
  try {
    url = new URL(path, base);
  } catch {
    throw new Error(
      `package path is not same-origin and inside the mount: ${path}`,
    );
  }
  if (
    url.origin !== base ||
    url.pathname !== path ||
    !url.pathname.startsWith(`${MOUNTED_RULESETS_PATH}/`)
  ) {
    throw new Error(
      `package path is not same-origin and inside the mount: ${path}`,
    );
  }
  return url;
}
