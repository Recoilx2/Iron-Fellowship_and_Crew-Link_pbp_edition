/**
 * Sign-in check shared by the AI functions (ticket #312): the caller's
 * RS256 access token is verified against the stack's public JWKS (the
 * gateway's VERIFY_JWT flag is off, so this runs in code), and one
 * reference code per error is minted here so a log line and the body a
 * caller sees can carry the same value. Moved out of the GM assistant's
 * `security.ts`/`env.ts` (ticket #151) so the builder and the assistant
 * verify callers the same way; what a verified caller may do (GM of a
 * campaign, creator of a ruleset) stays with each function.
 *
 * Tokens are RS256 (ticket #152): GoTrue signs access tokens with the
 * stack's RSA-3072 key and every verifier holds only the public JWKS. An
 * HS256 token — signed with any secret — is refused by the algorithm check.
 */

/**
 * One RSA public JWK from the stack's JWKS: the half of the signing key
 * every verifier holds (ticket #152). GoTrue signs access tokens with the
 * matching private key; callers present RS256 tokens carrying its `kid`.
 */
export interface RsaPublicJwk {
  kty: "RSA";
  kid: string;
  alg: "RS256";
  n: string;
  e: string;
}

/** The parsed public JWKS: the keys tokens are verified against. */
export type JwkSet = ReadonlyArray<RsaPublicJwk>;

/**
 * Parses the JWT_JWKS environment value into the key set, or null when it
 * is missing or malformed. Null means nothing can be verified: the runtime
 * wiring refuses to start without it.
 */
export function parseJwkSet(raw: string | undefined | null): JwkSet | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const keys = (parsed as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys) || keys.length === 0) return null;
  const jwks: RsaPublicJwk[] = [];
  for (const key of keys) {
    const jwk = key as Partial<RsaPublicJwk> | null;
    if (
      jwk?.kty === "RSA" &&
      typeof jwk.kid === "string" &&
      jwk.kid !== "" &&
      typeof jwk.n === "string" &&
      jwk.n !== "" &&
      typeof jwk.e === "string" &&
      jwk.e !== ""
    ) {
      jwks.push({ kty: "RSA", kid: jwk.kid, alg: "RS256", n: jwk.n, e: jwk.e });
    }
  }
  return jwks.length > 0 ? jwks : null;
}

export const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * One reference code per error response, minted here so the log line and
 * the body a caller sees carry the same value. Base32 without I, O, 0 and 1,
 * so a reference read aloud survives.
 */
export function mintReference(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return [...bytes]
    .map((b) => "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ"[b % 32])
    .join("");
}

export function base64UrlDecodeToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface VerifiedCaller {
  sub: string;
}

/**
 * Picks the JWK the token claims (by `kid`) from the stack's public JWKS.
 * Every token GoTrue mints carries the signing key's `kid`, so a token
 * without a known kid is not one of ours. Returns null when no key matches.
 */
function selectJwk(
  jwks: JwkSet,
  kid: string | undefined,
): RsaPublicJwk | null {
  if (kid) {
    return jwks.find((jwk) => jwk.kid === kid) ?? null;
  }
  return jwks.length === 1 ? jwks[0] : null;
}

/**
 * Verifies the caller's access token against the public JWKS. Only the
 * JWKS is needed, so any function's env object carrying `jwtJwks` passes
 * straight in. Returns the caller's subject, or null when the token is
 * missing, malformed, expired or signed by anything else.
 */
export async function verifyCaller(
  req: Request,
  env: { jwtJwks: JwkSet },
): Promise<VerifiedCaller | null> {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer (.+)$/.exec(header.trim());
  if (!match) return null;
  const token = match[1];
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;
  let headerJson: { alg?: string; kid?: string };
  let payload: { role?: string; exp?: number; sub?: string };
  try {
    headerJson = JSON.parse(
      new TextDecoder().decode(base64UrlDecodeToBytes(headerB64)),
    );
    payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecodeToBytes(payloadB64)),
    );
  } catch {
    return null;
  }
  // RS256 only (ticket #152): the stack's tokens are signed with the
  // GoTrue RSA key; an HS256 token — signed with any secret, old or new —
  // is refused before any key material is touched.
  if (!headerJson || headerJson.alg !== "RS256") return null;
  const jwk = selectJwk(env.jwtJwks, headerJson.kid);
  if (!jwk) return null;
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    return null;
  }
  let valid = false;
  try {
    valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlDecodeToBytes(signatureB64),
      new TextEncoder().encode(`${headerB64}.${payloadB64}`),
    );
  } catch {
    return null;
  }
  if (!valid) return null;
  if (!payload || payload.role !== "authenticated") return null;
  if (typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) {
    return null;
  }
  if (typeof payload.sub !== "string" || !UUID_PATTERN.test(payload.sub)) {
    return null;
  }
  return { sub: payload.sub };
}
