import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

const source = new URL("../static/", import.meta.url);
const output = new URL("../netlify-dist/", import.meta.url);
const publicFiles = [
  "app.js", "book-reader.js", "cinema-engine.js", "family-voice.js", "index.html", "print-book.css",
  "privacy.html", "story-circle.js", "styles.css", "terms.html",
];
const conceptArt = /<!-- INTERNAL-CONCEPT-ART:START -->[\s\S]*?<!-- INTERNAL-CONCEPT-ART:END -->/g;
const starterPortrait = /portraitUrl: "\/art\/characters\/[a-z0-9_-]+\.webp",\s*hasPortrait: true,/g;

const files = await Promise.all(publicFiles.map(async (file) => {
  const body = await readFile(new URL(file, source), "utf8");
  let publicBody = body;
  if (file === "index.html") {
    publicBody = body.replace(conceptArt, "")
      .replace('<div class="hero">', '<div class="hero hero-grid--single">')
      .replace('name="twitter:card" content="summary_large_image"', 'name="twitter:card" content="summary"');
  } else if (file === "app.js") {
    publicBody = body.replace(starterPortrait, 'portraitUrl: "",\n    hasPortrait: false,');
  }
  if (/INTERNAL-CONCEPT-ART|\/art\/|home-print-pdf|synthetic_fixtures/.test(publicBody)) {
    throw new Error(`Internal art or staff proof reference remains in ${file}.`);
  }
  return [file, publicBody];
}));

await rm(output, { recursive: true, force: true });
await mkdir(output);
await Promise.all(files.map(([file, body]) => writeFile(new URL(file, output), body)));
console.log(`Published ${files.length} public files to netlify-dist (internal art and staff proof excluded).`);
