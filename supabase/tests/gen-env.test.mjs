import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const genEnv = join(dir, "bin", "gen-env.py");

function parseEnv(text) {
  const vars = {};
  for (const line of text.split("\n")) {
    if (/^\s*#/.test(line) || !line.includes("=")) continue;
    const i = line.indexOf("=");
    vars[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return vars;
}

describe("bin/gen-env.py", () => {
  let tmp;
  let env;
  let other;
  before(() => {
    tmp = mkdtempSync(join(tmpdir(), "gen-env-"));
    const envOut = join(tmp, ".env");
    const otherOut = join(tmp, ".env.other");
    execFileSync("python3", [genEnv, "--out", envOut], { stdio: "pipe" });
    execFileSync("python3", [genEnv, "--port", "9000", "--site-port", "9001", "--out", otherOut], { stdio: "pipe" });
    env = parseEnv(readFileSync(envOut, "utf8"));
    other = parseEnv(readFileSync(otherOut, "utf8"));
    // The private signing JWK (GoTrue) and Storage's static secret live in
    // service-only files beside the main one.
    env.gotrue = parseEnv(readFileSync(join(tmp, ".env.gotrue"), "utf8"));
    other.gotrue = parseEnv(readFileSync(join(tmp, ".env.other.gotrue"), "utf8"));
    env.storage = parseEnv(readFileSync(join(tmp, ".env.storage"), "utf8"));
    other.storage = parseEnv(readFileSync(join(tmp, ".env.other.storage"), "utf8"));
    env.__tmp = tmp;
  });

  it("writes one env file on the default ports, with no game system", () => {
    assert.equal(env.API_GW_HTTP_PORT, "8000", "default gateway port is not 8000");
    assert.equal(env.SITE_HTTP_PORT, "8080", "default site port is not 8080");
    assert.equal(env.SUPABASE_PUBLIC_URL, "http://localhost:8000");
    assert.equal(env.SITE_URL, "http://localhost:8080");
    assert.equal(env.ENV_FILE, ".env", "env file does not name itself");
    assert.ok(
      !Object.keys(env).some((key) => key.includes("GAME")),
      "generated env file still sets a game system",
    );
    assert.equal(other.API_GW_HTTP_PORT, "9000", "custom gateway port not honoured");
    assert.equal(other.SITE_HTTP_PORT, "9001", "custom site port not honoured");
  });

  it("fills every secret with a fresh random value", () => {
    for (const v of [
      "POSTGRES_PASSWORD",
      "JWT_JWKS",
      "ANON_KEY",
      "SERVICE_ROLE_KEY",
      "SECRET_KEY_BASE",
      "REALTIME_DB_ENC_KEY_GCM",
      "PG_META_CRYPTO_KEY",
    ]) {
      assert.ok(env[v], `${v} blank`);
      assert.ok(other[v], `${v} blank in second generation`);
      assert.notEqual(env[v], other[v], `${v} identical across generations`);
    }
    assert.equal(env.REALTIME_DB_ENC_KEY_GCM.length, 32, "GCM key must be exactly 32 chars");
  });

  it("keeps the private signing key and Storage's static secret out of the shared env file", () => {
    assert.equal(env.JWT_KEYS, undefined, "shared env file carries JWT_KEYS");
    assert.equal(env.AUTH_JWT_SECRET, undefined, "shared env file carries AUTH_JWT_SECRET");
    assert.match(env.JWT_KEYS_FILE, /^\.env\.gotrue$/);
    assert.match(env.STORAGE_AUTH_FILE, /^\.env\.storage$/);
    assert.ok(env.gotrue.GOTRUE_JWT_KEYS, "GoTrue-only env file has no signing key");
    assert.notEqual(env.gotrue.GOTRUE_JWT_KEYS, other.gotrue.GOTRUE_JWT_KEYS, "same key in two generations");
    // The pinned GoTrue refuses to boot without GOTRUE_JWT_SECRET even when
    // keys are set: a random dead value rides along in the GoTrue-only file.
    assert.ok(env.gotrue.GOTRUE_JWT_SECRET, "GoTrue-only env file misses the boot-required secret");
    assert.notEqual(env.gotrue.GOTRUE_JWT_SECRET, other.gotrue.GOTRUE_JWT_SECRET);
    // Storage's static secret: boot check and object-URL signing only.
    assert.ok(env.storage.AUTH_JWT_SECRET, "storage-only env file misses its secret");
    assert.notEqual(env.storage.AUTH_JWT_SECRET, other.storage.AUTH_JWT_SECRET);
    const shared = Object.keys(env).filter((key) => key.startsWith("GOTRUE_JWT") || key === "AUTH_JWT_SECRET");
    assert.deepEqual(shared, [], "shared env file carries a service-only JWT variable");
  });

  it("generates one RSA key pair of at least 3072 bits", () => {
    const keys = JSON.parse(env.gotrue.GOTRUE_JWT_KEYS);
    assert.equal(keys.length, 1, "exactly one signing key");
    const [privateJwk] = keys;
    assert.equal(privateJwk.kty, "RSA");
    assert.equal(privateJwk.alg, "RS256");
    assert.equal(privateJwk.key_ops?.[0], "sign");
    const modulusBytes = Buffer.from(privateJwk.n, "base64url").length;
    assert.ok(modulusBytes >= 384, `RSA modulus must be at least 3072 bits, got ${modulusBytes * 8}`);
    for (const field of ["d", "p", "q", "dp", "dq", "qi"]) {
      assert.ok(privateJwk[field], `private JWK missing ${field}`);
    }
  });

  it("keeps the private key out of the public JWKS", () => {
    const [privateJwk] = JSON.parse(env.gotrue.GOTRUE_JWT_KEYS);
    const jwks = JSON.parse(env.JWT_JWKS);
    assert.equal(jwks.keys.length, 1);
    const [publicJwk] = jwks.keys;
    assert.equal(publicJwk.kid, privateJwk.kid, "public key must carry the signing key's kid");
    assert.equal(publicJwk.alg, "RS256");
    assert.equal(publicJwk.key_ops?.[0], "verify");
    for (const field of ["d", "p", "q", "dp", "dq", "qi"]) {
      assert.equal(publicJwk[field], undefined, `public JWKS leaks ${field}`);
    }
  });

  it("mints RS256 anon/service keys signed by the GoTrue-only private key", () => {
    const [privateJwk] = JSON.parse(env.gotrue.GOTRUE_JWT_KEYS);
    const publicKey = createPublicKey({ key: { ...privateJwk, key_ops: undefined }, format: "jwk" });
    for (const [key, role] of [["ANON_KEY", "anon"], ["SERVICE_ROLE_KEY", "service_role"]]) {
      const [h, p, s] = env[key].split(".");
      const header = JSON.parse(Buffer.from(h, "base64url").toString());
      const payload = JSON.parse(Buffer.from(p, "base64url").toString());
      assert.equal(header.alg, "RS256");
      assert.equal(header.kid, privateJwk.kid, `${key} must carry the signing key's kid`);
      assert.equal(payload.role, role);
      assert.equal(payload.iss, "supabase");
      const ok = cryptoVerify("sha256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url"));
      assert.ok(ok, `${key} signature invalid`);
    }
  });
});
