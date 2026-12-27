import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

const source = new URL("../static/", import.meta.url);
const output = new URL("../netlify-dist/", import.meta.url);
const publicFiles = ["app.js", "cinema-engine.js", "index.html", "privacy.html", "styles.css", "terms.html"];
const conceptArt = /<!-- INTERNAL-CONCEPT-ART:START -->[\s\S]*?<!-- INTERNAL-CONCEPT-ART:END -->/g;

const files = await Promise.all(publicFiles.map(async (file) => {
  const body = await readFile(new URL(file, source), "utf8");
  const publicBody = file === "index.html"
    ? body.replace(conceptArt, "").replace('<div class="hero">', '<div class="hero hero-grid--single">')
    : body;
  if (/INTERNAL-CONCEPT-ART|\/art\/|home-print-pdf|synthetic_fixtures/.test(publicBody)) {
    throw new Error(`Internal art or staff proof reference remains in ${file}.`);
  }
  return [file, publicBody];
}));

await rm(output, { recursive: true, force: true });
await mkdir(output);
await Promise.all(files.map(([file, body]) => writeFile(new URL(file, output), body)));
console.log(`Published ${files.length} public files to netlify-dist (internal art and staff proof excluded).`);
