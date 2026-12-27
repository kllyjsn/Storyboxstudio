(function (root) {
  "use strict";

  const ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|vs|etc)\.$/i;

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function splitReadAlongSentences(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    const raw = [];
    let start = 0;
    for (let i = 0; i < clean.length; i += 1) {
      const ch = clean[i];
      if (ch !== "." && ch !== "!" && ch !== "?") continue;
      let end = i + 1;
      while (end < clean.length && /["'”’)\]]/.test(clean[end])) {
        end += 1;
      }
      if (end < clean.length && !/\s/.test(clean[end])) continue;
      const candidate = clean.slice(start, end).trim();
      if (ch === "." && ABBREVIATIONS.test(clean.slice(start, i + 1).trim())) {
        continue;
      }
      if (candidate) {
        raw.push(candidate);
        start = end;
        while (start < clean.length && /\s/.test(clean[start])) start += 1;
        i = start - 1;
      }
    }
    const tail = clean.slice(start).trim();
    if (tail) raw.push(tail);
    return raw.length ? raw : [clean];
  }

  function computeSentenceTimings(sentences, startSec, endSec) {
    const list = Array.isArray(sentences) ? sentences.filter(Boolean) : [];
    const start = Number.isFinite(startSec) ? Math.max(0, startSec) : 0;
    const end = Number.isFinite(endSec) ? Math.max(start, endSec) : start;
    const duration = Math.max(0.01, end - start);
    if (!list.length) return [];
    const weights = list.map((s) => {
      const words = String(s).trim().split(/\s+/).filter(Boolean).length;
      const pauseBonus = /[.!?]["'”’)\]]?$/.test(s) ? 1.2 : 0.4;
      return Math.max(2, words + pauseBonus);
    });
    const total = weights.reduce((sum, w) => sum + w, 0) || 1;
    let cursor = start;
    return list.map((text, index) => {
      const span = index === list.length - 1 ? Math.max(0, end - cursor) : (weights[index] / total) * duration;
      const segStart = cursor;
      const segEnd = index === list.length - 1 ? end : cursor + span;
      cursor = segEnd;
      return { index, text, start: segStart, end: segEnd };
    });
  }

  function activeSentenceIndexAtTime(timings, currentTime) {
    if (!Array.isArray(timings) || !timings.length || !Number.isFinite(currentTime)) return -1;
    if (currentTime < timings[0].start - 0.05) return 0;
    for (let i = 0; i < timings.length; i += 1) {
      if (currentTime < timings[i].end - 0.02 || i === timings.length - 1) {
        return i;
      }
    }
    return timings.length - 1;
  }

  function sanitizeImageSrc(src) {
    if (typeof src !== "string") return "";
    const trimmed = src.trim();
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return trimmed;
    if (/^blob:/.test(trimmed)) return trimmed;
    if (/^\/art\/[a-zA-Z0-9/_-]+\.(?:webp|png|jpe?g)$/.test(trimmed)) return trimmed;
    return "";
  }

  function buildPrintableBookHtml(story, spreads, imageSources = []) {
    const safeTitle = escapeHtml(story?.title || "Storybox Storybook");
    const safeSummary = escapeHtml(story?.summary || "");
    const safeParentNote = escapeHtml(story?.parent_note || "");
    const minutes = Number(story?.estimated_minutes) || 5;
    const list = Array.isArray(spreads) && spreads.length
      ? spreads
      : (Array.isArray(story?.chapters) ? story.chapters : []).map((ch, idx) => ({
          chapterIndex: idx,
          chapterTitle: ch?.heading || `Chapter ${idx + 1}`,
          text: ch?.text || "",
        }));
    const safeImages = (Array.isArray(imageSources) ? imageSources : []).map(sanitizeImageSrc);
    const coverImage = safeImages.find(Boolean) || "";
    const totalPages = list.length + 2;

    const spreadPages = list
      .map((spread, idx) => {
        const imgSrc = safeImages[idx] || "";
        const chapterNum = Number.isInteger(spread.chapterIndex) ? spread.chapterIndex + 1 : idx + 1;
        const heading = escapeHtml(spread.chapterTitle || `Chapter ${chapterNum}`);
        const paragraphs = String(spread.text || "")
          .split(/\n+/)
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => `<p>${escapeHtml(p)}</p>`)
          .join("");
        return `
        <section class="book-page spread-page">
          <div class="page-top">
            <span class="chapter-eyebrow">Chapter ${chapterNum}</span>
            <h2>${heading}</h2>
          </div>
          ${
            imgSrc
              ? `<figure class="spread-art"><img src="${imgSrc}" alt="${heading} watercolor illustration"></figure>`
              : ""
          }
          <div class="spread-text${imgSrc ? "" : " text-only"}">${paragraphs}</div>
          <footer class="page-footer">
            <span>${safeTitle}</span>
            <span>Page ${idx + 2} of ${totalPages}</span>
          </footer>
        </section>`;
      })
      .join("\n");

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${safeTitle} — Storybox Studio Picture Book</title>
  <style>
    @page {
      size: letter portrait;
      margin: 0.5in;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #fdf9f0;
      color: #2f261e;
      font-family: Georgia, "Iowan Old Style", "Palatino Linotype", serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .book-page {
      width: 100%;
      min-height: 9.8in;
      padding: 0.45in 0.5in;
      background: #fffdf8;
      border: 1px solid #e5d8c3;
      border-radius: 14px;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      break-after: page;
    }
    .book-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .cover-page {
      justify-content: center;
      align-items: center;
      text-align: center;
      background: radial-gradient(circle at 50% 18%, #fff6e2 0%, #fffdf8 62%, #f7efe0 100%);
      border: 2px solid #d9c3a3;
      gap: 0.25in;
    }
    .cover-eyebrow {
      font-family: system-ui, -apple-system, sans-serif;
      text-transform: uppercase;
      letter-spacing: 0.14em;
      font-size: 9.5pt;
      font-weight: 700;
      color: #a95134;
    }
    .cover-page h1 {
      margin: 0;
      font-size: 30pt;
      line-height: 1.15;
      color: #2b2118;
      max-width: 16ch;
    }
    .cover-summary {
      margin: 0;
      font-size: 13pt;
      line-height: 1.55;
      color: #5b4d40;
      max-width: 44ch;
    }
    .cover-art {
      margin: 0.1in 0;
      width: 5.2in;
      max-width: 100%;
      aspect-ratio: 16 / 10;
      border-radius: 14px;
      overflow: hidden;
      border: 1px solid #dfcfb7;
      box-shadow: 0 8px 24px rgba(72, 57, 43, 0.12);
    }
    .cover-art img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .cover-meta {
      margin-top: 0.15in;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 10pt;
      color: #776657;
    }
    .page-top {
      margin-bottom: 0.2in;
    }
    .chapter-eyebrow {
      font-family: system-ui, -apple-system, sans-serif;
      text-transform: uppercase;
      letter-spacing: 0.12em;
      font-size: 8.5pt;
      font-weight: 700;
      color: #a95134;
    }
    .page-top h2 {
      margin: 0.05in 0 0;
      font-size: 18pt;
      line-height: 1.25;
      color: #2b2118;
    }
    .spread-art {
      margin: 0 0 0.28in;
      width: 100%;
      max-height: 4.5in;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid #e6d9c5;
      background: #faf3e5;
    }
    .spread-art img {
      width: 100%;
      height: 100%;
      max-height: 4.5in;
      object-fit: cover;
      display: block;
    }
    .spread-text {
      font-size: 15.5pt;
      line-height: 1.72;
      color: #2c231b;
    }
    .spread-text.text-only {
      font-size: 16.5pt;
      margin-top: 0.25in;
    }
    .spread-text p {
      margin: 0 0 0.18in;
    }
    .page-footer {
      margin-top: auto;
      padding-top: 0.2in;
      border-top: 1px solid #ede2d0;
      display: flex;
      justify-content: space-between;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 8.5pt;
      color: #847465;
    }
    .back-page {
      justify-content: center;
      align-items: center;
      text-align: center;
      gap: 0.22in;
      background: radial-gradient(circle at 50% 45%, #fff8ea 0%, #fffdf8 70%);
    }
    .back-ornament {
      font-size: 24pt;
      color: #c76444;
    }
    .back-page h2 {
      margin: 0;
      font-size: 28pt;
      color: #2b2118;
    }
    .back-note {
      max-width: 44ch;
      padding: 0.2in 0.28in;
      border-radius: 12px;
      background: #faf3e5;
      border: 1px solid #e5d8c3;
      font-size: 11.5pt;
      line-height: 1.55;
      color: #514438;
    }
    .back-credit {
      margin-top: 0.25in;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 9.5pt;
      color: #7d6d5d;
    }
    @media screen {
      body {
        padding: 24px;
        background: #efe6d5;
      }
      .book-page {
        max-width: 7.5in;
        margin: 0 auto 24px;
        box-shadow: 0 12px 30px rgba(72, 57, 43, 0.12);
      }
    }
  </style>
</head>
<body>
  <section class="book-page cover-page">
    <div class="cover-eyebrow">Storybox Studio Keepsake Book</div>
    <h1>${safeTitle}</h1>
    ${coverImage ? `<figure class="cover-art"><img src="${coverImage}" alt="${safeTitle} cover illustration"></figure>` : ""}
    ${safeSummary ? `<p class="cover-summary">${safeSummary}</p>` : ""}
    <div class="cover-meta">${minutes}-minute family picture book · ${list.length} ${list.length === 1 ? "page" : "pages"}</div>
  </section>
  ${spreadPages}
  <section class="book-page back-page">
    <div class="back-ornament" aria-hidden="true">✦</div>
    <h2>The End</h2>
    ${safeParentNote ? `<div class="back-note"><strong>Parent note:</strong> ${safeParentNote}</div>` : ""}
    <p class="back-credit">Made privately for our family with Storybox Studio</p>
  </section>
</body>
</html>`;
  }

  const api = {
    splitReadAlongSentences,
    computeSentenceTimings,
    activeSentenceIndexAtTime,
    buildPrintableBookHtml,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.StoryboxBookReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
