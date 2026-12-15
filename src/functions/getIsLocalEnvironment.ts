/**
 * Whether the app is running on localhost: local development only, where
 * developer-facing extras (copying ids) show. Tests run in node, where no
 * location exists; that reads as not local.
 */
export function getIsLocalEnvironment() {
  return typeof location !== "undefined" && location.hostname === "localhost";
}
