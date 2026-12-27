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

  function textWeight(text) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean).length;
    const pauseBonus = /[.!?]["'”’)\]]?$/.test(String(text || "")) ? 1.2 : 0.4;
    return Math.max(2, words + pauseBonus);
  }

  function computeSentenceTimings(sentences, startSec, endSec, { leadInText = "" } = {}) {
    const list = Array.isArray(sentences) ? sentences.filter(Boolean) : [];
    const start = Number.isFinite(startSec) ? Math.max(0, startSec) : 0;
    const end = Number.isFinite(endSec) ? Math.max(start, endSec) : start;
    const duration = Math.max(0.01, end - start);
    if (!list.length) return [];
    const leadWeight = String(leadInText || "").trim() ? textWeight(leadInText) + 0.8 : 0;
    const weights = list.map(textWeight);
    const total = leadWeight + weights.reduce((sum, w) => sum + w, 0) || 1;
    let cursor = start + (leadWeight / total) * duration;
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
    if (currentTime < timings[0].start - 0.05) return -1;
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

  function paginateTextForPrint(text, firstPageLimit, continuationLimit) {
    const sentences = splitReadAlongSentences(text);
    if (!sentences.length) return [""];
    const pages = [];
    let current = "";
    let limit = firstPageLimit;
    for (const sentence of sentences) {
      const next = current ? `${current} ${sentence}` : sentence;
      if (current && next.length > limit) {
        pages.push(current);
        current = sentence;
        limit = continuationLimit;
      } else {
        current = next;
      }
    }
    if (current) pages.push(current);
    return pages;
  }

  function buildPrintableBookHtml(
    story,
    spreads,
    imageSources = [],
    { stylesheetHref = "/print-book.css", inlineCss = "" } = {}
  ) {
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
    const safeCssHref = /^(?:\/|https?:\/\/[^"'\s]+\/)[a-zA-Z0-9/_-]+\.css$/.test(String(stylesheetHref || ""))
      ? escapeHtml(stylesheetHref)
      : "/print-book.css";
    const styleTag = inlineCss
      ? `<style>${String(inlineCss).replace(/<\/style>/gi, "<\\/style>")}</style>`
      : `<link rel="stylesheet" href="${safeCssHref}">`;

    const interiorPages = [];
    list.forEach((spread, idx) => {
      const imgSrc = safeImages[idx] || "";
      const chapterNum = Number.isInteger(spread.chapterIndex) ? spread.chapterIndex + 1 : idx + 1;
      const heading = spread.chapterTitle || `Chapter ${chapterNum}`;
      const chunks = paginateTextForPrint(spread.text || "", imgSrc ? 620 : 1250, 1250);
      chunks.forEach((chunk, chunkIdx) => {
        interiorPages.push({
          chapterNum,
          heading: chunkIdx === 0 ? heading : `${heading} (continued)`,
          imgSrc: chunkIdx === 0 ? imgSrc : "",
          text: chunk,
        });
      });
    });

    const totalPages = interiorPages.length + 2;
    const spreadPages = interiorPages
      .map((page, idx) => {
        const heading = escapeHtml(page.heading);
        const paragraphs = String(page.text || "")
          .split(/\n+/)
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => `<p>${escapeHtml(p)}</p>`)
          .join("");
        return `
        <section class="book-page spread-page">
          <div class="page-top">
            <span class="chapter-eyebrow">Chapter ${page.chapterNum}</span>
            <h2>${heading}</h2>
          </div>
          ${
            page.imgSrc
              ? `<figure class="spread-art"><img src="${page.imgSrc}" alt="${heading} watercolor illustration"></figure>`
              : ""
          }
          <div class="spread-text${page.imgSrc ? "" : " text-only"}">${paragraphs}</div>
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
  ${styleTag}
</head>
<body>
  <section class="book-page cover-page">
    <div class="cover-eyebrow">Storybox Studio Keepsake Book</div>
    <h1>${safeTitle}</h1>
    ${coverImage ? `<figure class="cover-art"><img src="${coverImage}" alt="${safeTitle} cover illustration"></figure>` : ""}
    ${safeSummary ? `<p class="cover-summary">${safeSummary}</p>` : ""}
    <div class="cover-meta">${minutes}-minute family picture book · ${interiorPages.length} ${interiorPages.length === 1 ? "page" : "pages"}</div>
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
