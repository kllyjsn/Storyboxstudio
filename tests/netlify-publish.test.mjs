import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");

test("Netlify publishes no staff proof or uncleared concept artwork", () => {
  const config = read("netlify.toml");
  assert.match(config, /publish = "netlify-dist"/);
  assert.match(config, /command = "node scripts\/build_netlify\.mjs"/);
  execFileSync(process.execPath, ["scripts/build_netlify.mjs"], { cwd: fileURLToPath(root) });
  const published = readdirSync(new URL("netlify-dist/", root), { recursive: true }).sort();
  assert.deepEqual(published, [
    "app.js", "book-reader.js", "cinema-engine.js", "family-voice.js", "index.html", "print-book.css",
    "privacy.html", "story-circle.js", "styles.css", "terms.html",
  ]);
  assert.match(read("netlify-dist/index.html"), /<script src="\/cinema-engine\.js" defer><\/script>/);
  assert.equal(read("netlify-dist/cinema-engine.js"), read("static/cinema-engine.js"));
  const index = read("netlify-dist/index.html");
  for (const script of ["book-reader.js", "family-voice.js", "story-circle.js"]) {
    assert.ok(index.includes(`<script src="/${script}" defer></script>`));
    assert.equal(read(`netlify-dist/${script}`), read(`static/${script}`));
  }
  assert.equal(read("netlify-dist/print-book.css"), read("static/print-book.css"));
  assert.match(index, /<meta name="twitter:card" content="summary">/);
  assert.doesNotMatch(index, /(?:og|twitter):image/);
  assert.match(read("netlify-dist/index.html"), /<div class="hero hero-grid--single">/);
  assert.doesNotMatch(read("netlify-dist/index.html"), /class="hero-art"/);
  assert.match(read("netlify-dist/styles.css"), /\.hero-grid--single\s*\{\s*grid-template-columns: 1fr;/);
  assert.doesNotMatch(read("static/index.html"), /hero-grid--single/);

  const provenance = JSON.parse(read("docs/art-provenance.json"));
  assert.equal(provenance.public_launch_cleared, false);
  const app = read("netlify-dist/app.js");
  const starters = app.match(/const STARTER_CHARACTERS = (\[[\s\S]*?\]);/);
  assert.ok(starters);
  const characters = runInNewContext(starters[1]);
  assert.deepEqual(Array.from(characters, (character) => character.id),
    provenance.assets.flatMap((asset) => asset.character_id ? [asset.character_id] : []));
  for (const character of characters) {
    assert.equal(character.portraitUrl, "");
    assert.equal(character.hasPortrait, false);
  }
  const heldNames = provenance.assets.flatMap(({ file, poster, captions }) =>
    [file, poster, captions].filter(Boolean).map((path) => path.split("/").pop()));
  for (const file of published) {
    const body = read(`netlify-dist/${file}`);
    assert.doesNotMatch(body, /home-print-pdf|synthetic_fixtures|INTERNAL-CONCEPT-ART/);
    for (const name of heldNames) assert.ok(!body.includes(name), `${name} leaked into ${file}`);
  }
  const functions = readdirSync(new URL("netlify/functions/", root)).sort();
  for (const file of functions) {
    assert.doesNotMatch(file, /pdf|staff/);
    assert.doesNotMatch(read(`netlify/functions/${file}`), /home-print-pdf|synthetic_fixtures/);
  }
});
