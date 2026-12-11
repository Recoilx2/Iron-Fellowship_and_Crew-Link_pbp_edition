import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(dir, p), "utf8");
const exists = (p) => existsSync(join(dir, p));
// Config text without full-line comments: checks target the configuration,
// while comments stay free to name dropped services honestly.
const code = (text) =>
  text
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");

describe("supabase compose template", () => {
  it("template files exist", () => {
    for (const f of [
      "docker-compose.yml",
      ".env.example",
      "envoy/envoy.yaml",
      "envoy/cds.yaml",
      "envoy/lds.template.yaml",
      "envoy/docker-entrypoint.sh",
      "studio.docker-compose.yml",
      "migrate/apply.sh",
      "migrations/README.md",
      "site/Dockerfile",
      "site/nginx.conf",
      "mailer/Dockerfile",
      "mailer/package.json",
      "mailer/package-lock.json",
      "mailer/render.js",
      "mailer/worker.js",
      "mailer/README.md",
      "mailer/render.test.mjs",
    ]) {
      assert.ok(exists(f), `missing ${f}`);
    }
  });

  const compose = () => read("docker-compose.yml");
  const serviceBlock = (text, name) => {
    const m = text.match(new RegExp(`^  ${name}:\\s*$`, "m"));
    assert.ok(m, `service ${name} missing`);
  };

  it("keeps exactly the trimmed service set", () => {
    const text = compose();
    for (const s of ["db", "auth", "rest", "realtime", "storage", "api-gw", "functions", "hocuspocus", "mailer", "migrate", "site"]) {
      serviceBlock(text, s);
    };
    for (const s of ["studio", "meta", "imgproxy", "supavisor", "analytics", "vector", "pooler", "kong"]) {
      assert.ok(!new RegExp(`^  ${s}:\\s*$`, "m").test(text), `dropped service ${s} present`);
    }
  });

  it("builds the note server from the repo with a memory cap and no published ports", () => {
    const text = code(compose());
    const m = text.match(/^  hocuspocus:\s*$/m);
    assert.ok(m, "service hocuspocus missing");
    const after = text.slice(m.index + m[0].length);
    const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
    const block = next === -1 ? after : after.slice(0, next);
    assert.ok(block.includes("./hocuspocus"), "hocuspocus is not built from supabase/hocuspocus");
    assert.ok(/mem_limit\s*:\s*\S+/.test(block), "hocuspocus has no memory cap");
    assert.ok(/JWT_JWKS/.test(block), "hocuspocus does not get the public token JWKS");
    assert.ok(!/JWT_SECRET/.test(block), "hocuspocus still gets a symmetric token secret");
    assert.ok(/POSTGRES_PASSWORD/.test(block), "hocuspocus does not get the database password");
    assert.ok(!/ports\s*:/.test(block), "hocuspocus publishes a host port instead of hiding behind the gateway");
  });

  it("runs a capped mailer with no published ports", () => {
    const text = code(compose());
    const m = text.match(/^  mailer:\s*$/m);
    assert.ok(m, "service mailer missing");
    const after = text.slice(m.index + m[0].length);
    const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
    const block = next === -1 ? after : after.slice(0, next);
    assert.ok(block.includes("./mailer"), "mailer is not built from supabase/mailer");
    assert.ok(/mem_limit\s*:\s*\S+/.test(block), "mailer has no memory cap");
    assert.ok(!/ports\s*:/.test(block), "mailer publishes a host port");
    assert.ok(block.includes("host-gateway"), "mailer cannot reach host-bound test SMTP");
    for (const v of [
      "DATABASE_URL",
      "SITE_URL",
      "EMAIL_NOTIFICATIONS_ENABLED",
      "MAILER_POLL_SECONDS",
      "SMTP_HOST",
      "SMTP_PORT",
      "SMTP_USER",
      "SMTP_PASS",
      "SMTP_ADMIN_EMAIL",
    ]) {
      assert.ok(block.includes(v), `mailer is not configured with ${v}`);
    }
    const example = read(".env.example");
    for (const v of ["EMAIL_NOTIFICATIONS_ENABLED", "MAILER_POLL_SECONDS", "MAILER_MEMORY_LIMIT"]) {
      assert.ok(new RegExp(`^${v}=`, "m").test(example), `${v} not documented in .env.example`);
    }
    assert.ok(
      /^EMAIL_NOTIFICATIONS_ENABLED=false$/m.test(example),
      "email notifications must be opt-in at the operator level too"
    );
  });

  it("runs the pure mailer tests and the email live test in CI", () => {
    const workflow = read("../.github/workflows/supabase-smoke.yml");
    assert.ok(
      workflow.includes('"supabase/mailer/render.test.mjs"'),
      "static job does not run the mailer render test"
    );
    assert.ok(
      /LIVE_SMTP_CAPTURE_PORT=2525 ENV_FILE=\.env\.live tests\/live\.sh/.test(workflow),
      "live job does not enable the email delivery test's fake SMTP server"
    );
  });

  it("has no fixed container names and no fixed project name", () => {
    const text = compose();
    assert.ok(!/container_name\s*:/.test(text), "fixed container_name found");
    assert.ok(!/^name\s*:/m.test(text), "fixed project name found");
  });

  it("is single-copy: gateway port is interpolated and no db ports are published", () => {
    const text = compose();
    assert.ok(text.includes("${API_GW_HTTP_PORT"), "API_GW_HTTP_PORT not interpolated");
    assert.ok(!text.includes("6543"), "pooler port still referenced");
    assert.ok(!text.includes("GAME"), "compose still sets a game system");
  });

  it("state lives in named volumes, not shared bind mounts", () => {
    const text = compose();
    assert.ok(/^  db-data:\s*$/m.test(text), "db-data named volume missing");
    assert.ok(/^  storage-data:\s*$/m.test(text), "storage-data named volume missing");
    assert.ok(!text.includes("./volumes/db/data"), "db data still a bind mount");
    assert.ok(!text.includes("./volumes/storage:/var/lib/storage"), "storage data still a bind mount");
  });

  it("realtime uses AES-256-GCM only, never the ECB default", () => {
    const text = compose();
    assert.ok(/DB_ENC_KEY_GCM\s*:/.test(text), "DB_ENC_KEY_GCM missing");
    assert.ok(/DB_ENC_WRITE_GCM\s*:\s*["']?true["']?/.test(text), "DB_ENC_WRITE_GCM not true");
    assert.ok(!/DB_ENC_KEY\s*:/.test(text.replace(/DB_ENC_KEY_GCM/g, "")), "legacy ECB DB_ENC_KEY still set");
    assert.ok(!/REALTIME_DB_ENC_KEY(?!_GCM)/.test(text), "legacy REALTIME_DB_ENC_KEY still referenced");
  });

  it("realtime limits are set explicitly", () => {
    const text = compose();
    for (const v of [
      "TENANT_MAX_BYTES_PER_SECOND",
      "TENANT_MAX_CHANNELS_PER_CLIENT",
      "TENANT_MAX_CONCURRENT_USERS",
      "TENANT_MAX_EVENTS_PER_SECOND",
      "TENANT_MAX_JOINS_PER_SECOND",
    ]) {
      assert.ok(text.includes(v), `${v} missing`);
    }
  });

  it("authorizes presence writes on private realtime topics", () => {
    const text = read("realtime-auth/20261127170000_realtime_presence_write.sql");
    assert.ok(text.includes("FOR INSERT TO authenticated"), "no INSERT policy for presence writes");
    assert.ok(text.includes("'channel-posts%'"), "chat post topic family missing from presence policy");
    for (const family of [
      "assistant-conversations%",
      "assistant-messages%",
      "assistant-outline-versions%",
    ]) {
      assert.ok(text.includes(`'${family}'`), `presence policy missing ${family}`);
    }
    assert.ok(text.includes("'broadcast', 'presence'"), "presence extension not allowed");
  });

  it("realtime keeps its Host-header network alias", () => {
    assert.ok(compose().includes("realtime-dev.supabase-realtime"), "realtime alias missing in compose");
    assert.ok(
      read("envoy/lds.template.yaml").includes("host_rewrite_literal: realtime-dev.supabase-realtime"),
      "host_rewrite_literal missing in gateway routes",
    );
  });

  it("storage image transformation is off with no imgproxy dependency", () => {
    const text = code(compose());
    assert.ok(/ENABLE_IMAGE_TRANSFORMATION\s*:\s*["']false["']/.test(text), "transformation not off");
    assert.ok(!/imgproxy/i.test(text), "imgproxy still referenced");
  });

  it("gateway has no dependency on dropped services", () => {
    const text = code(compose());
    assert.ok(!/studio/.test(text), "studio still referenced");
  });

  it("functions runtime has a lowered memory ceiling", () => {
    const text = compose();
    assert.ok(text.includes("FUNCTIONS_MEMORY_LIMIT"), "FUNCTIONS_MEMORY_LIMIT missing");
    assert.ok(!text.includes(":-2g"), "default 2g memory ceiling still present");
  });

  it("migrations apply automatically and gate the data services", () => {
    const text = code(compose());
    serviceBlock(text, "migrate");
    assert.ok(/service_completed_successfully/.test(text), "nothing waits for migrate");
    // Storage brings its own schema (storage.buckets) at boot, and the
    // portrait and homebrew migrations need it, so storage boots before
    // migrate runs instead of waiting for it. PostgREST tolerates an empty
    // schema and reloads as migrate applies, so rest boots early too.
    for (const s of ["rest", "storage"]) {
      const m = text.match(new RegExp(`^  ${s}:\\s*$`, "m"));
      assert.ok(m, `service ${s} missing`);
      const after = text.slice(m.index + m[0].length);
      const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
      const block = next === -1 ? after : after.slice(0, next);
      assert.ok(!block.includes("migrate"), `${s} must not wait for migrate`);
    }
    for (const s of ["realtime"]) {
      const m = text.match(new RegExp(`^  ${s}:\\s*$`, "m"));
      assert.ok(m, `service ${s} missing`);
      const after = text.slice(m.index + m[0].length);
      const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
      const block = next === -1 ? after : after.slice(0, next);
      assert.ok(block.includes("migrate"), `${s} does not wait for migrate`);
    }
    // Migrate runs after storage is healthy so the bucket migrations land
    // on a storage schema that already exists.
    {
      const m = text.match(/^  migrate:\s*$/m);
      assert.ok(m, "service migrate missing");
      const after = text.slice(m.index + m[0].length);
      const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
      const block = next === -1 ? after : after.slice(0, next);
      assert.ok(block.includes("storage"), "migrate does not wait for storage");
    }
  });

  it("every compose variable is documented in .env.example", () => {
    const text = compose() + "\n" + read("studio.docker-compose.yml");
    const used = new Set([...text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]));
    const example = read(".env.example");
    const documented = new Set([...example.matchAll(/^#?\s*([A-Za-z_][A-Za-z0-9_]*)=/gm)].map((m) => m[1]));
    for (const v of used) {
      assert.ok(documented.has(v), `${v} used in compose but missing from .env.example`);
    }
  });

  it("secrets are blank in .env.example", () => {
    const example = read(".env.example");
    for (const v of [
      "POSTGRES_PASSWORD",
      "JWT_KEYS_FILE",
      "JWT_JWKS",
      "STORAGE_AUTH_FILE",
      "ANON_KEY",
      "SERVICE_ROLE_KEY",
      "SECRET_KEY_BASE",
      "REALTIME_DB_ENC_KEY_GCM",
      "PG_META_CRYPTO_KEY",
    ]) {
      assert.ok(new RegExp(`^${v}=\\s*$`, "m").test(example), `${v} is not blank`);
    }
  });

  it("signs tokens asymmetrically and never wires the old shared secret", () => {
    const text = code(compose());
    // The shared HS256 secret is gone entirely (ticket #152).
    assert.ok(!/\$\{JWT_SECRET\}/.test(compose()), "compose still interpolates JWT_SECRET");
    // GoTrue alone holds the private signing key: it arrives through its own
    // env file, and only the auth service lists it. It only verifies RS256.
    {
      const m = text.match(/^  auth:\s*$/m);
      assert.ok(m, "service auth missing");
      const after = text.slice(m.index + m[0].length);
      const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
      const block = next === -1 ? after : after.slice(0, next);
      assert.ok(
        /env_file:[\s\S]*?\n\s+-\s+\$\{JWT_KEYS_FILE\}/.test(block),
        "auth does not read the GoTrue-only key file",
      );
      assert.ok(/GOTRUE_JWT_VALID_METHODS\s*:\s*RS256/.test(block), "auth does not pin RS256");
      // The public JWKS must not be interpolated into the auth service: it
      // holds the private key, the verifiers hold the public one.
      assert.ok(!/JWT_JWKS/.test(block), "auth must not need the public JWKS: it holds the private key");
    }
    // Every verifier sees the public JWKS, and no service sees the private
    // key: it is delivered only through the GoTrue-only env file.
    {
      const m = text.match(/^  rest:\s*$/m);
      assert.ok(m, "service rest missing");
      const after = text.slice(m.index + m[0].length);
      const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
      const block = next === -1 ? after : after.slice(0, next);
      assert.ok(/PGRST_JWT_SECRET\s*:\s*\$\{JWT_JWKS\}/.test(block), "rest does not verify with the public JWKS");
    }
    {
      const m = text.match(/^  realtime:\s*$/m);
      assert.ok(m, "service realtime missing");
      const after = text.slice(m.index + m[0].length);
      const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
      const block = next === -1 ? after : after.slice(0, next);
      assert.ok(/API_JWT_JWKS\s*:\s*\$\{JWT_JWKS\}/.test(block), "realtime does not verify with the public JWKS");
      // No app-level admin secret: with none configured, realtime's /api
      // endpoints (health, tenant management) refuse every caller, so no
      // HS256 token is accepted anywhere in realtime.
      const blockCode = block
        .split("\n")
        .filter((l) => !/^\s*#/.test(l))
        .join("\n");
      assert.ok(!/API_JWT_SECRET/.test(blockCode), "realtime still gets an HS256 admin secret");
    }
    {
      const m = text.match(/^  storage:\s*$/m);
      assert.ok(m, "service storage missing");
      const after = text.slice(m.index + m[0].length);
      const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
      const block = next === -1 ? after : after.slice(0, next);
      assert.ok(/JWT_JWKS\s*:\s*\$\{JWT_JWKS\}/.test(block), "storage does not verify with the public JWKS");
      // The static secret arrives through its own env file (the patched
      // verifier verifies nothing with it); it must not be interpolated
      // into the shared environment, where an empty value would override
      // the file and fail the boot check.
      assert.ok(/-\s+\$\{STORAGE_AUTH_FILE\}/.test(block), "storage does not read its secret-only env file");
      assert.ok(!/AUTH_JWT_SECRET/.test(block), "storage interpolates its static secret");
      // The mounted verifier patch must be built from the pinned image.
      const storageImage = text.match(/^    image:\s*supabase\/storage-api:(\S+)$/m)?.[1];
      assert.ok(storageImage, "storage image line missing");
      assert.ok(/\.\/storage\/jwt\.js:\/app\/dist\/internal\/auth\/jwt\.js:ro/.test(block), "the patched verifier is not mounted");
      const patched = read("storage/jwt.js");
      assert.ok(
        patched.includes(`supabase/storage-api ${storageImage}`),
        `the patched verifier was not built from ${storageImage}`,
      );
      assert.ok(patched.includes("is not accepted"), "the patched verifier does not refuse HMAC tokens");
      assert.ok(
        patched.includes("HMAC token signing is not accepted"),
        "the patched verifier still mints HMAC tokens",
      );
      // The S3 protocol authenticates with SigV4 (HMAC-SHA256) and mints
      // HS256 session tokens: it must stay off.
      assert.ok(/S3_PROTOCOL_ENABLED\s*:\s*["']false["']/.test(block), "the S3 protocol endpoint is enabled");
      assert.ok(!/S3_PROTOCOL_ACCESS_KEY/.test(block), "storage still receives S3 protocol keys");
    }
    assert.ok(
      [...text.matchAll(/-\s+\$\{JWT_KEYS_FILE\}/g)].length === 1,
      "only the auth service may read the GoTrue-only key file",
    );
  });

  it("forks the realtime tenant seed and release config on the pinned image", () => {
    const text = compose();
    assert.ok(/SEED_SELF_HOST\s*:\s*["']true["']/.test(text), "realtime tenant seeding is off");
    const image = text.match(/^    image:\s*supabase\/realtime:(\S+)$/m)?.[1];
    assert.ok(image, "realtime image line missing");
    const version = image.replace(/^v/, "");
    assert.ok(
      text.includes(`./realtime/seeds.exs:/app/lib/realtime-${version}/priv/repo/seeds.exs:ro`),
      `the seed fork is not mounted over the pinned image's seeds (realtime-${version})`,
    );
    assert.ok(
      text.includes(`./realtime/runtime.exs:/app/releases/${version}/runtime.exs:ro`),
      `the release-config fork is not mounted over the pinned image's runtime.exs (realtime-${version})`,
    );
    const seeds = read("realtime/seeds.exs");
    assert.ok(seeds.includes("API_JWT_JWKS"), "seed fork does not read the public JWKS");
    const seedsCode = seeds
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
    assert.ok(seedsCode.includes('"jwt_secret" => nil'), "seed fork must seed the tenant with no HS256 secret");
    assert.ok(!/API_JWT_SECRET/.test(seedsCode), "seed fork must not copy the admin secret into the tenant");
    const runtime = read("realtime/runtime.exs");
    const runtimeCode = runtime
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
    assert.ok(
      /metrics_jwt_secret\s*=\s*\[\]/.test(runtimeCode),
      "release-config fork must leave the metrics verifier no secret",
    );
    assert.ok(!/METRICS_JWT_SECRET/.test(runtimeCode), "release-config fork still reads METRICS_JWT_SECRET");
    assert.ok(exists("realtime/healthcheck.sh"), "realtime healthcheck script missing");
    assert.ok(
      /test:\s*\["CMD",\s*"\/bin\/sh",\s*"\/realtime\/healthcheck.sh"\]/.test(text),
      "realtime healthcheck does not run the mounted script",
    );
  });
});

describe("trimmed envoy config", () => {
  it("has no meta or studio clusters", () => {
    const cds = read("envoy/cds.yaml");
    for (const c of ["auth", "rest", "realtime", "storage", "functions", "hocuspocus"]) {
      assert.ok(new RegExp(`name:\\s*${c}\\b`).test(cds), `cluster ${c} missing`);
    }
    assert.ok(!/name:\s*(meta|studio)\b/.test(cds), "meta/studio cluster still present");
    assert.ok(!/address:\s*(meta|studio)\b/.test(cds), "meta/studio address still present");
  });

  it("has a route to the note server, unprotected at the gateway", () => {
    const lds = read("envoy/lds.template.yaml");
    assert.ok(/cluster:\s*hocuspocus\b/.test(lds), "no route to the hocuspocus cluster");
    assert.ok(/prefix:\s*\/hocuspocus/.test(lds), "no /hocuspocus route prefix");
    // Authentication is the Supabase token inside the Hocuspocus protocol,
    // checked per note by the server: the gateway must not demand an API key.
    const names = [...lds.matchAll(/- name:\s*(\S+)/g)]
      .map((m) => m[1])
      .filter((n) => n.includes("hocuspocus"));
    assert.ok(names.length > 0, "hocuspocus route has no name");
    const protectedBlock = lds.slice(lds.indexOf("PROTECTED_ROUTES"));
    for (const n of names) {
      assert.ok(
        !protectedBlock.includes(`"${n}"`) && !protectedBlock.includes(`['${n}']`),
        `hocuspocus route ${n} demands an API key`
      );
    }
  });

  it("has no routes to dropped services", () => {
    const lds = read("envoy/lds.template.yaml");
    assert.ok(!/cluster:\s*(meta|studio)\b/.test(lds), "route to meta/studio still present");
    assert.ok(!/- name: pg-protected/.test(lds), "pg-protected route still present");
    assert.ok(!/prefix: \/api\/mcp/.test(lds), "/api/mcp route still present");
    assert.ok(!/prefix: \/mcp\b/.test(lds), "/mcp route still present");
    for (const c of ["auth", "rest", "realtime", "storage", "functions", "hocuspocus"]) {
      assert.ok(new RegExp(`cluster:\\s*${c}\\b`).test(lds), `route to ${c} missing`);
    }
  });

  it("entrypoint still renders the key placeholders", () => {
    const entry = read("envoy/docker-entrypoint.sh");
    assert.ok(entry.includes("ANON_KEY") && entry.includes("SERVICE_ROLE_KEY"), "key substitution missing");
  });
});

describe("studio add-on", () => {
  it("defines only studio and meta, with no fixed names", () => {
    const text = read("studio.docker-compose.yml");
    assert.ok(/^  studio:\s*$/m.test(text), "studio service missing");
    assert.ok(/^  meta:\s*$/m.test(text), "meta service missing");
    assert.ok(!/container_name\s*:/.test(text), "fixed container_name found");
  });
});
