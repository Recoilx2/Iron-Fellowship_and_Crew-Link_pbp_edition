import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(dir, p), "utf8");
const exists = (p) => existsSync(join(dir, p));

describe("site container", () => {
  it("ships no per-game env files", () => {
    for (const name of [
      "game-ironsworn.env",
      "game-starforged.env",
      "game-default.env",
    ]) {
      assert.ok(!exists(`site/${name}`), `${name} still ships`);
    }
  });

  it("ships a site config naming the site, agreeing with the built-in defaults", () => {
    const siteConfig = JSON.parse(read("site/config/site.json"));
    assert.equal(siteConfig.name, "Iron Fellowship");

    const themesSource = readFileSync(
      join(dir, "..", "src/providers/ThemeProvider/themes/theme.types.ts"),
      "utf8",
    );
    const themesBlock = themesSource.match(/enum Themes \{([^}]*)\}/);
    assert.ok(themesBlock, "Themes enum not found");
    const themeValues = [...themesBlock[1].matchAll(/=\s*"([^"]+)"/g)].map(
      (m) => m[1],
    );
    assert.ok(
      themeValues.includes(siteConfig.theme),
      `site config theme ${siteConfig.theme} is not a known theme`,
    );

    // The default name appears in the built page, the loader default and
    // the shipped site config; the three must agree or a rename is silent.
    const loader = readFileSync(
      join(dir, "..", "src/config/siteConfig.ts"),
      "utf8",
    );
    const defaultName = loader.match(
      /DEFAULT_SITE_CONFIG[^}]*name:\s*"([^"]+)"/s,
    )?.[1];
    assert.ok(defaultName, "loader default site name not found");
    assert.equal(siteConfig.name, defaultName);
    const indexHtml = readFileSync(join(dir, "..", "index.html"), "utf8");
    assert.equal(indexHtml.match(/<title>([^<]+)<\/title>/)?.[1], defaultName);
    // No static og:site_name in the built page: HeadProvider writes the
    // sole tag at runtime from the site config, and a second static tag
    // made the browser test's locator match two elements in CI (#294).
    assert.ok(
      !indexHtml.includes('property="og:site_name"'),
      "built page carries a duplicate static og:site_name tag",
    );
  });

  it("ships one neutral link-preview picture instead of the branded ones", () => {
    // Every theme previews with the same neutral picture (#294): the old
    // per-family opengraph images baked a site name and hostname into
    // the preview, so they no longer ship.
    assert.ok(
      exists("../public/assets/opengraph-default.png"),
      "neutral opengraph image is not shipped",
    );
    // The og:image:width/height tags (1200x630) must match the picture.
    const png = readFileSync(
      join(dir, "..", "public/assets/opengraph-default.png"),
    );
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), 1200, "preview width is not 1200");
    assert.equal(png.readUInt32BE(20), 630, "preview height is not 630");
    for (const branded of [
      "../public/assets/ironsworn/opengraph-default.png",
      "../public/assets/starforged/opengraph-default.png",
      // The branded preview's source template ships from public/ too.
      "../public/assets/ironsworn/ironsworn-opengraph-template.svg",
    ]) {
      assert.ok(!exists(branded), `${branded} still ships`);
    }
    const indexHtml = readFileSync(join(dir, "..", "index.html"), "utf8");
    assert.ok(
      indexHtml.includes("/assets/opengraph-default.png"),
      "built page does not reference the neutral preview picture",
    );
    assert.ok(
      !indexHtml.includes("/assets/ironsworn/opengraph") &&
        !indexHtml.includes("/assets/starforged/opengraph"),
      "built page still references a branded preview picture",
    );
  });

  it("ships an example config-file ruleset fixture with mechanics", () => {
    const manifest = JSON.parse(read("site/config/rulesets/manifest.json"));
    assert.equal(manifest.version, 1);
    const ref = manifest.ruleset;
    assert.equal(ref.type, "ruleset");
    assert.equal(ref.replacesBase, undefined);
    assert.equal(ref.path, "/config/rulesets/frontier.json");

    const pkg = JSON.parse(read(`site/config/rulesets/${ref.path.split("/").pop()}`));
    assert.equal(pkg._id, ref.id);
    assert.equal(pkg.datasworn_version, "0.3.0");
    assert.deepEqual(pkg["x-mechanics"].progressTracks, ["Oath", "Trail", "Peril"]);
    assert.equal(pkg["x-mechanics"].actionTotalCap, 12);
    assert.equal(
      pkg.rules.special_tracks.legacy_of_oaths.label,
      "Legacy of Oaths",
      "fixture has a special track driven by the config-file ruleset"
    );
    assert.equal(
      pkg.moves.frontier_moves.contents.swear_an_oath.name,
      "Swear a Frontier Oath",
      "fixture has no move to render in a campaign"
    );
    assert.ok(
      !exists("site/config-replacement"),
      "the replacement config folder was not removed"
    );
  });

  it("builds the site with no game system baked in", () => {
    assert.ok(exists("site/Dockerfile"), "site/Dockerfile missing");
    const text = read("site/Dockerfile");
    const args = [...text.matchAll(/^ARG (\S+)/gm)].map((m) =>
      m[1].split("=")[0],
    );
    assert.deepEqual(
      args,
      ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_CHAT_IMAGE_MAX_MB"],
      "the site image takes a build arg other than the Supabase connection and image cap",
    );
    assert.ok(
      !text.includes("VITE_GAME"),
      "a game system is baked into the client",
    );
    assert.ok(!text.includes("game-"), "a per-game env file is selected");
    assert.ok(
      text.includes("rm -f ./.env ./.env.production"),
      "a local env file from the build context could bake config in",
    );
    assert.ok(/npm run build/.test(text), "does not build the site");
    assert.ok(
      /nginx|serve/.test(text),
      "does not serve the built site"
    );
    assert.ok(
      /VITE_SUPABASE_URL/.test(text) && /VITE_SUPABASE_ANON_KEY/.test(text),
      "Supabase connection is not baked in at build time"
    );
  });

  it("serves app routes from index.html", () => {
    assert.ok(exists("site/nginx.conf"), "site/nginx.conf missing");
    const text = read("site/nginx.conf");
    assert.ok(
      /try_files[^;]*\/index\.html/.test(text),
      "no SPA fallback to index.html"
    );
  });

  it("serves module scripts (.mjs) as JavaScript for module workers", () => {
    const text = read("site/nginx.conf");
    assert.ok(
      /application\/javascript[^;]*\bmjs\b/.test(text),
      "nginx does not serve .mjs as application/javascript; the pinned " +
        "nginx mime.types has no mjs mapping, so browsers refuse module " +
        "workers (the pdf.js worker, ticket #325)"
    );
  });

  it("serves the ruleset volume read-only", () => {
    const nginx = read("site/nginx.conf");
    assert.ok(
      /location \/config\/ \{/.test(nginx),
      "nginx has no /config/ location"
    );
    assert.ok(
      nginx.includes("alias /usr/share/nginx/config/;"),
      "/config/ is not aliased to the mounted volume"
    );

    const text = read("docker-compose.yml");
    const m = text.match(/^  site:\s*$/m);
    assert.ok(m, "site service missing");
    const after = text.slice(m.index + m[0].length);
    const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
    const block = next === -1 ? after : after.slice(0, next);
    assert.ok(
      block.includes(":/usr/share/nginx/config:ro"),
      "site does not mount the ruleset volume read-only"
    );
    assert.ok(
      block.includes("${RULESETS_CONFIG_DIR"),
      "the ruleset volume is not the configured directory"
    );
    assert.ok(
      /^RULESETS_CONFIG_DIR=\S+$/m.test(read(".env.example")),
      "RULESETS_CONFIG_DIR is not documented in .env.example"
    );
  });

  it("ships a mounted manifest and Datasworn package fixture", () => {
    const manifest = JSON.parse(read("site/config/rulesets/manifest.json"));
    assert.equal(manifest.version, 1);
    const ref = manifest.expansions.find((e) => e.id === "mounted_e2e");
    assert.ok(ref, "manifest does not name the mounted_e2e expansion");
    assert.equal(ref.type, "expansion");
    assert.equal(ref.path, "/config/rulesets/mounted_e2e.json");

    const pkg = JSON.parse(read("site/config/rulesets/mounted_e2e.json"));
    assert.equal(pkg._id, ref.id);
    assert.equal(pkg.type, ref.type);
    assert.equal(pkg.datasworn_version, "0.3.0");
    assert.equal(pkg.ruleset, "classic");
    assert.equal(
      pkg.moves.mounted?.contents?.check_the_mount?.name,
      "Check the Mount",
      "fixture has no move to render on the Rules page"
    );
  });

  it("compose runs one site and tells it no game system", () => {
    const text = read("docker-compose.yml");
    assert.ok(/^  site:\s*$/m.test(text), "site service missing");
    const block = text.slice(text.search(/^  site:\s*$/m));
    assert.ok(!block.includes("GAME"), "site is told its game system");
    assert.ok(
      block.includes("${SITE_HTTP_PORT"),
      "site port is not configured"
    );
  });

  it("env example configures the site port, with no game system", () => {
    const text = read(".env.example");
    assert.ok(!/^GAME/m.test(text), "env example still sets a game system");
    assert.ok(
      /^ENV_FILE=\.env$/m.test(text),
      "env example does not name the one env file"
    );
    assert.ok(
      /^SITE_HTTP_PORT=\d+$/m.test(text),
      "SITE_HTTP_PORT default missing"
    );
  });

  it("smoke test serves the site with the generic default branding", () => {
    const text = read("tests/smoke.sh");
    assert.ok(text.includes("SITE_HTTP_PORT"), "site is not checked");
    assert.ok(
      text.includes("Iron Fellowship") && !text.includes("Crew Link"),
      "site branding is not verified"
    );
  });

  it("keeps secrets and bulk out of the site build context", () => {
    assert.ok(exists("../.dockerignore"), "root .dockerignore missing");
    const text = readFileSync(join(dir, "..", ".dockerignore"), "utf8");
    assert.ok(
      text.includes("supabase/.env"),
      "the env file is not excluded"
    );
    assert.ok(
      text.includes("!supabase/.env.example"),
      "the example env file must stay includable"
    );
  });
});
