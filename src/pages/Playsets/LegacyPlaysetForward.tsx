import { Navigate, useLocation } from "react-router-dom";
import { BASE_ROUTES, basePaths } from "routes";
import { LEGACY_PLAYSETS_PATH } from "./routes";

/**
 * Forwards one old /playsets address to its /adventures match (#730),
 * keeping the id, /builder, the query string and the hash, and
 * replacing the history entry so Back does not bounce. A replace
 * Navigate rather than a loader redirect because a loader's Request
 * drops the hash fragment, and the hash must survive the forward.
 */
export function LegacyPlaysetForward() {
  const location = useLocation();
  const remainder = location.pathname.slice(LEGACY_PLAYSETS_PATH.length);
  return (
    <Navigate
      to={`${basePaths[BASE_ROUTES.PLAYSETS]}${remainder}${location.search}${location.hash}`}
      replace
    />
  );
}
