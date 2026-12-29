// Main service for the Edge Runtime container.
//
// Routes /gm-assistant/* to the GM assistant proxy (spec #10) and
// /builder/* to the ruleset builder (spec #248, ticket #316); every other
// /functions/v1/* request gets a 404 with a stable, machine-readable body so
// operators can tell "no such function" apart from "gateway or runtime down"
// (the smoke test and CI probe rely on that code). The route list is shared
// with the handler and the browser client (protocol.ts, ticket #151), so
// the three sides cannot drift.
import { createGmAssistantHandler } from "../gm-assistant/handler.ts";
import { isGmAssistantPath } from "../gm-assistant/protocol.ts";
import { createBuilderHandler } from "../builder/handler.ts";
import { isBuilderPath } from "../builder/protocol.ts";
import { parseJwkSet } from "../_shared/ai/caller.ts";
import { logServerError } from "../_shared/ai/log.ts";

// The public JWKS every caller token is verified against (RS256,
// ticket #152). Missing or malformed key material is a broken deployment,
// not a request problem: refuse to start so the container never comes up
// half-verified.
const jwtJwks = parseJwkSet(Deno.env.get("JWT_JWKS"));
if (!jwtJwks) {
  logServerError(
    "BOOT_CONFIG",
    "JWT_JWKS is missing or malformed; cannot verify caller tokens",
    { status: 500 },
  );
  Deno.exit(1);
}

const handleGmAssistant = createGmAssistantHandler({
  endpoint: Deno.env.get("GM_ASSISTANT_ENDPOINT") ?? "",
  apiKey: Deno.env.get("GM_ASSISTANT_API_KEY") ?? "",
  allowedModels: Deno.env.get("GM_ASSISTANT_ALLOWED_MODELS") ?? "",
  imageModels: Deno.env.get("GM_ASSISTANT_IMAGE_MODELS") ?? "",
  toolModels: Deno.env.get("GM_ASSISTANT_TOOL_MODELS") ?? "",
  contextTokens: Deno.env.get("GM_ASSISTANT_CONTEXT_TOKENS") ?? "",
  jwtJwks,
  supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
  anonKey: Deno.env.get("SUPABASE_ANON_KEY") ?? "",
  siteUrl: Deno.env.get("SITE_URL") ?? "",
  webContainerUrl: Deno.env.get("WEB_CONTAINER_URL") ?? "",
});

// The builder routes share the GM assistant's endpoint, key and allowed
// models (decision #309): one AI path to secure, configured once.
const handleBuilder = createBuilderHandler({
  endpoint: Deno.env.get("GM_ASSISTANT_ENDPOINT") ?? "",
  apiKey: Deno.env.get("GM_ASSISTANT_API_KEY") ?? "",
  allowedModels: Deno.env.get("GM_ASSISTANT_ALLOWED_MODELS") ?? "",
  imageModels: Deno.env.get("GM_ASSISTANT_IMAGE_MODELS") ?? "",
  contextTokens: Deno.env.get("GM_ASSISTANT_CONTEXT_TOKENS") ?? "",
  jwtJwks,
  supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
  anonKey: Deno.env.get("SUPABASE_ANON_KEY") ?? "",
  siteUrl: Deno.env.get("SITE_URL") ?? "",
});

Deno.serve((req: Request): Promise<Response> => {
  const { pathname } = new URL(req.url);
  if (isGmAssistantPath(pathname)) {
    return handleGmAssistant(req);
  }
  if (isBuilderPath(pathname)) {
    return handleBuilder(req);
  }
  // OPTIONS on any other /gm-assistant/* or /builder/* path still reaches
  // the handler, which answers preflight refusals with a bodyless 404.
  if (req.method === "OPTIONS" && pathname.startsWith("/gm-assistant/")) {
    return handleGmAssistant(req);
  }
  if (req.method === "OPTIONS" && pathname.startsWith("/builder/")) {
    return handleBuilder(req);
  }
  return Promise.resolve(
    Response.json(
      {
        code: "FUNCTIONS_NOT_CONFIGURED",
        message: "No server functions are deployed yet",
      },
      { status: 404 },
    ),
  );
});
