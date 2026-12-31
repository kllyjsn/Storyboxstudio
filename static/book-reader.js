(function (root) {
  "use strict";

  const ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|vs|etc)\.$/i;
  const MAX_PDF_DEDICATION_LENGTH = 120;
  // Trust hold: needs server-side approval tokens, dedication moderation, and the AI colophon.
  const KEEPSAKE_SQUARE_ENABLED = false;
  const PDF_FORMATS = Object.freeze({
    letter: Object.freeze({
      id: "letter",
      label: "Home Booklet (Letter)",
      shortLabel: 'Letter 8.5×11"',
      ptWidth: 612,
      ptHeight: 792,
      bleedPt: 0,
      trimBox: null,
      pageW: 1275,
      pageH: 1650,
      dpi: 150,
      bleedPx: 0,
      frameInset: 42,
      margin: 104,
      filenameSuffix: "picture-book",
    }),
    "keepsake-square": Object.freeze({
      id: "keepsake-square",
      label: '8×8" Keepsake Square (Print-shop bleed)',
      shortLabel: '8×8" Keepsake Square',
      ptWidth: 594,
      ptHeight: 594,
      bleedPt: 9,
      trimBox: Object.freeze([9, 9, 585, 585]),
      pageW: 2475,
      pageH: 2475,
      dpi: 300,
      bleedPx: 38,
      frameInset: 112,
      margin: 210,
      filenameSuffix: "keepsake-8x8-book",
    }),
  });

  function getPdfFormatSpec(format) {
    return format === "keepsake-square" ? PDF_FORMATS["keepsake-square"] : PDF_FORMATS.letter;
  }

  function sanitizePdfDedication(value) {
    return String(value ?? "")
      .replace(/<[^>]*>/g, "")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_PDF_DEDICATION_LENGTH);
  }

  function shouldIncludeDedicationPage({ format = "letter", dedication = "" } = {}) {
    const spec = getPdfFormatSpec(format);
    return spec.id === "keepsake-square" || Boolean(sanitizePdfDedication(dedication));
  }

  function computePdfPageCounts({ storyPageCount = 0, guidePageCount = 0, hasDedicationPage = false } = {}) {
    const coverPages = 1;
    const dedicationPages = hasDedicationPage ? 1 : 0;
    const interiorPages = Math.max(0, Math.floor(Number(storyPageCount) || 0));
    const backPages = Math.max(1, Math.floor(Number(guidePageCount) || 0));
    const totalPages = coverPages + dedicationPages + interiorPages + backPages;
    const firstStoryPageNumber = coverPages + dedicationPages + 1;
    return {
      coverPages,
      dedicationPages,
      interiorPages,
      backPages,
      totalPages,
      firstStoryPageNumber,
    };
  }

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
    const seenHtmlChapters = new Set();
    list.forEach((spread, idx) => {
      const imgSrc = safeImages[idx] || "";
      const chapterNum = Number.isInteger(spread.chapterIndex) ? spread.chapterIndex + 1 : idx + 1;
      const isChapterStart = !seenHtmlChapters.has(chapterNum);
      seenHtmlChapters.add(chapterNum);
      const heading = spread.chapterTitle || `Chapter ${chapterNum}`;
      const chunks = paginateTextForPrint(spread.text || "", imgSrc ? 620 : 1250, 1250);
      chunks.forEach((chunk, chunkIdx) => {
        const showChapterHeading = isChapterStart && chunkIdx === 0;
        interiorPages.push({
          chapterNum,
          heading: showChapterHeading ? heading : "",
          showChapterHeading,
          imgSrc: chunkIdx === 0 ? imgSrc : "",
          text: chunk,
        });
      });
    });

    const totalPages = interiorPages.length + 2;
    const spreadPages = interiorPages
      .map((page, idx) => {
        const heading = escapeHtml(page.heading);
        const artAlt = heading || `Chapter ${page.chapterNum}`;
        const paragraphs = String(page.text || "")
          .split(/\n+/)
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => `<p>${escapeHtml(p)}</p>`)
          .join("");
        return `
        <section class="book-page spread-page">
          ${
            page.showChapterHeading
              ? `<div class="page-top">
            <span class="chapter-eyebrow">Chapter ${page.chapterNum}</span>
            <h2>${heading}</h2>
          </div>`
              : ""
          }
          ${
            page.imgSrc
              ? `<figure class="spread-art"><img src="${page.imgSrc}" alt="${artAlt} watercolor illustration"></figure>`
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
    <div class="cover-meta">${minutes}-minute family picture book · ${interiorPages.length} story ${interiorPages.length === 1 ? "page" : "pages"} · ${totalPages} pages total</div>
  </section>
  ${spreadPages}
  <section class="book-page back-page">
    <div class="back-ornament" aria-hidden="true">✦</div>
    <h2>The End</h2>
    <p class="back-credit">Made privately for our family with Storybox Studio</p>
  </section>
</body>
</html>`;
  }

  function buildPdfFromJpegPages(pages) {
    const encoder = new TextEncoder();
    const chunks = [];
    let offset = 0;
    const pushBytes = (bytes) => {
      chunks.push(bytes);
      offset += bytes.length;
    };
    const pushStr = (str) => pushBytes(encoder.encode(str));

    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    const offsets = [0];
    const pageList = Array.isArray(pages) ? pages : [];
    const totalObjs = 3 + pageList.length * 3;
    const fontObj = totalObjs;
    const kidRefs = pageList.map((_, idx) => `${3 + idx * 3} 0 R`).join(" ");

    const pdfTextLines = (value) => {
      const ascii = String(value || "")
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/[—–]/g, "-")
        .replace(/…/g, "...")
        .normalize("NFKD")
        .replace(/[^\x20-\x7e\n]/g, "");
      return ascii
        .split(/\n+/)
        .flatMap((line) => line.match(/.{1,110}(?:\s|$)|.{1,110}/g) || [""])
        .map((line) => line.trim())
        .filter(Boolean);
    };
    const pdfEscape = (value) => String(value).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

    offsets[1] = offset;
    pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    offsets[2] = offset;
    pushStr(`2 0 obj\n<< /Type /Pages /Count ${pageList.length} /Kids [${kidRefs}] >>\nendobj\n`);

    pageList.forEach((page, idx) => {
      const pageObj = 3 + idx * 3;
      const contentObj = 4 + idx * 3;
      const imageObj = 5 + idx * 3;
      const ptW = Number(page.ptWidth) || 612;
      const ptH = Number(page.ptHeight) || 792;
      const pxW = Number(page.width) || 1275;
      const pxH = Number(page.height) || 1650;
      const jpegBytes = page.bytes instanceof Uint8Array ? page.bytes : new Uint8Array(page.bytes || []);

      const trimBoxStr =
        Array.isArray(page.trimBox) && page.trimBox.length === 4
          ? ` /BleedBox [0 0 ${ptW} ${ptH}] /TrimBox [${page.trimBox.map((n) => Number(n) || 0).join(" ")}]`
          : "";
      offsets[pageObj] = offset;
      pushStr(
        `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}]${trimBoxStr} /Resources << /XObject << /Im0 ${imageObj} 0 R >> /Font << /F1 ${fontObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
      );

      const textRuns = Array.isArray(page.textRuns) ? page.textRuns : [];
      const positionedText = textRuns
        .map((run) => {
          const line = pdfTextLines(run?.text).join(" ");
          return line
            ? {
                line,
                x: (Number(run?.x) || 0) * (ptW / pxW),
                y: ptH - (Number(run?.y) || 0) * (ptH / pxH),
                size: Math.max(6, (Number(run?.fontSize) || 16) * (ptH / pxH)),
              }
            : null;
        })
        .filter(Boolean)
        .map(
          ({ line, x, y, size }) =>
            `BT\n/F1 ${size.toFixed(2)} Tf\n3 Tr\n1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm\n(${pdfEscape(line)}) Tj\nET\n`
        )
        .join("");
      const accessibleLines = positionedText ? [] : pdfTextLines(page.accessibleText);
      const fallbackText = accessibleLines.length
        ? `BT\n/F1 10 Tf\n3 Tr\n36 ${Math.max(36, ptH - 36)} Td\n12 TL\n${accessibleLines
            .map((line, lineIdx) => `${lineIdx ? "T*\n" : ""}(${pdfEscape(line)}) Tj`)
            .join("\n")}\nET\n`
        : "";
      const textStream = positionedText || fallbackText;
      const streamStr = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n${textStream}`;
      offsets[contentObj] = offset;
      pushStr(
        `${contentObj} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}endstream\nendobj\n`
      );

      offsets[imageObj] = offset;
      pushStr(
        `${imageObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
      );
      pushBytes(jpegBytes);
      pushStr("\nendstream\nendobj\n");
    });

    offsets[fontObj] = offset;
    pushStr(`${fontObj} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`);

    const xrefOffset = offset;
    pushStr(`xref\n0 ${totalObjs + 1}\n`);
    pushStr("0000000000 65535 f \n");
    for (let i = 1; i <= totalObjs; i += 1) {
      pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
    }
    pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const output = new Uint8Array(offset);
    let pos = 0;
    for (const chunk of chunks) {
      output.set(chunk, pos);
      pos += chunk.length;
    }
    return output;
  }

  function loadImageForCanvas(src) {
    return new Promise((resolve) => {
      if (!src || typeof Image !== "function") {
        resolve(null);
        return;
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      const done = (value) => resolve(value);
      img.onload = () => done(img);
      img.onerror = () => done(null);
      img.src = src;
    });
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const paragraphs = String(text || "")
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const lines = [];
    paragraphs.forEach((paragraph, pIdx) => {
      const words = paragraph.split(/\s+/).filter(Boolean);
      let line = "";
      const pushLongToken = (token) => {
        for (const ch of Array.from(token)) {
          const next = line + ch;
          if (line && ctx.measureText(next).width > maxWidth) {
            lines.push(line);
            line = ch;
          } else {
            line = next;
          }
        }
      };
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
          line = candidate;
        } else {
          if (line) {
            lines.push(line);
            line = "";
          }
          if (ctx.measureText(word).width > maxWidth) {
            pushLongToken(word);
          } else {
            line = word;
          }
        }
      }
      if (line) lines.push(line);
      if (pIdx < paragraphs.length - 1) lines.push("");
    });
    return lines;
  }

  function drawRoundedImage(ctx, img, x, y, w, h, radius) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    ctx.clip();

    const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
    const boxAspect = w / Math.max(1, h);
    let drawW = w;
    let drawH = h;
    let drawX = x;
    let drawY = y;
    if (imgAspect > boxAspect) {
      drawW = h * imgAspect;
      drawX = x - (drawW - w) / 2;
    } else {
      drawH = w / imgAspect;
      drawY = y - (drawH - h) / 2;
    }
    ctx.drawImage(img, drawX, drawY, drawW, drawH);
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = "#dfd4c3";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  function canvasToJpegBytes(canvas, quality = 0.88) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        async (blob) => {
          if (!blob) {
            reject(new Error("Could not render PDF page."));
            return;
          }
          try {
            const buf = await blob.arrayBuffer();
            resolve(new Uint8Array(buf));
          } catch (err) {
            reject(err);
          }
        },
        "image/jpeg",
        quality
      );
    });
  }

  async function renderStorybookPdfBlob(story, spreads, imageSources = [], options = {}) {
    if (!KEEPSAKE_SQUARE_ENABLED && getPdfFormatSpec(options?.format).id === "keepsake-square") {
      throw new Error("The 8×8 Keepsake Square export is not available yet.");
    }
    if (typeof document === "undefined") {
      throw new Error("PDF rendering requires a browser canvas.");
    }
    const spec = getPdfFormatSpec(options?.format);
    const isSquare = spec.id === "keepsake-square";
    const dedication = sanitizePdfDedication(options?.dedication);
    const hasDedicationPage = shouldIncludeDedicationPage({ format: spec.id, dedication });
    const title = String(story?.title || "Storybox Storybook");
    const summary = String(story?.summary || "");
    const minutes = Number(story?.estimated_minutes) || 5;
    const list = Array.isArray(spreads) && spreads.length
      ? spreads
      : (Array.isArray(story?.chapters) ? story.chapters : []).map((ch, idx) => ({
          chapterIndex: idx,
          chapterTitle: ch?.heading || ch?.title || `Chapter ${idx + 1}`,
          text: ch?.text || "",
        }));
    const safeImages = (Array.isArray(imageSources) ? imageSources : []).map(sanitizeImageSrc);
    const coverImageSrc = safeImages.find(Boolean) || "";

    const interiorPages = [];
    const seenPdfChapters = new Set();
    list.forEach((spread, idx) => {
      const imgSrc = safeImages[idx] || "";
      const chapterNum = Number.isInteger(spread.chapterIndex) ? spread.chapterIndex + 1 : idx + 1;
      const isChapterStart = !seenPdfChapters.has(chapterNum);
      seenPdfChapters.add(chapterNum);
      const heading = spread.chapterTitle || `Chapter ${chapterNum}`;
      const chunks = paginateTextForPrint(spread.text || "", imgSrc ? 520 : 1050, 1050);
      chunks.forEach((chunk, chunkIdx) => {
        const showChapterHeading = isChapterStart && chunkIdx === 0;
        interiorPages.push({
          chapterNum,
          heading: showChapterHeading ? heading : "",
          showChapterHeading,
          imgSrc: chunkIdx === 0 ? imgSrc : "",
          text: chunk,
        });
      });
    });

    const pageW = spec.pageW;
    const pageH = spec.pageH;
    const margin = spec.margin;
    const contentW = pageW - margin * 2;
    const L = isSquare
      ? {
          borderWidth: 5,
          ruleWidth: 3,
          eyebrowFont: "700 32px -apple-system, BlinkMacSystemFont, sans-serif",
          eyebrowSize: 32,
          coverEyebrowY: 300,
          coverTitleFont: "600 88px Georgia, serif",
          coverTitleSize: 88,
          coverTitleY: 420,
          coverTitleLineH: 102,
          coverArtRatio: 0.52,
          coverArtRadius: 36,
          coverArtTopPad: 28,
          coverArtBottomPad: 96,
          coverNoArtPad: 110,
          coverSummaryFont: "italic 42px Georgia, serif",
          coverSummarySize: 42,
          coverSummaryLineH: 60,
          coverSummaryMaxY: pageH - 290,
          coverMetaFont: "500 34px -apple-system, BlinkMacSystemFont, sans-serif",
          coverMetaSize: 34,
          coverMetaY: pageH - 210,
          dedicationOrnamentFont: "400 72px Georgia, serif",
          dedicationEyebrowFont: "700 30px -apple-system, BlinkMacSystemFont, sans-serif",
          dedicationEyebrowSize: 30,
          dedicationBodyFont: "italic 62px Georgia, serif",
          dedicationBodySize: 62,
          dedicationBodyLineH: 88,
          dedicationSubFont: "500 30px -apple-system, BlinkMacSystemFont, sans-serif",
          dedicationSubSize: 30,
          chapterEyebrowY: 270,
          chapterEyebrowFont: "700 32px -apple-system, BlinkMacSystemFont, sans-serif",
          chapterEyebrowSize: 32,
          headingFont: "600 62px Georgia, serif",
          headingSize: 62,
          headingY: 350,
          headingLineH: 76,
          spreadArtRatio: 0.52,
          spreadArtRadius: 30,
          spreadArtTopPad: 20,
          spreadArtBottomPad: 92,
          spreadNoArtPad: 46,
          bodyImgSize: 46,
          bodyImgLineH: 72,
          bodyTextSize: 50,
          bodyTextLineH: 78,
          maxTextY: pageH - 290,
          footerRuleY: pageH - 220,
          footerTextY: pageH - 165,
          footerFont: "500 32px -apple-system, BlinkMacSystemFont, sans-serif",
          footerSize: 32,
          backOrnamentFont: "400 84px Georgia, serif",
          backOrnamentOffset: 170,
          backTitleFont: "600 104px Georgia, serif",
          backTitleSize: 104,
          backTitleOffset: 30,
          backCreditFont: "italic 44px Georgia, serif",
          backCreditSize: 44,
          backCreditOffset: 76,
          guideOrnamentFont: "400 68px Georgia, serif",
          guideOrnamentY: 270,
          guideTitleFont: "600 90px Georgia, serif",
          guideTitleSize: 90,
          guideTitleY: 374,
          guideContHeaderY: 260,
          guideCardInset: 18,
          guideCardTopFirst: 438,
          guideCardTopCont: 300,
          guideCardBottomPad: 230,
          guideCardPadX: 68,
          guideStartYFirst: 516,
          guideStartYCont: 376,
          guideMaxY: pageH - 280,
          guideEyebrowFont: "700 30px system-ui, -apple-system, sans-serif",
          guideEyebrowSize: 30,
          guideEyebrowGap: 68,
          guideSubheadFont: "600 44px Georgia, serif",
          guideSubheadSize: 44,
          guideSubheadGap: 60,
          guideQFont: "400 38px Georgia, serif",
          guideQSize: 38,
          guideQGap: 54,
          guideBodyFont: "400 36px Georgia, serif",
          guideBodySize: 36,
          guideBodyGap: 52,
          guideSpacerSm: 12,
          guideSpacerMd: 14,
          guideSpacerLg: 26,
          guideCreditFont: "italic 38px Georgia, serif",
          guideCreditSize: 38,
          guideCreditY: pageH - 165,
        }
      : {
          borderWidth: 3,
          ruleWidth: 2,
          eyebrowFont: "700 22px -apple-system, BlinkMacSystemFont, sans-serif",
          eyebrowSize: 22,
          coverEyebrowY: 170,
          coverTitleFont: "600 58px Georgia, serif",
          coverTitleSize: 58,
          coverTitleY: 260,
          coverTitleLineH: 68,
          coverArtRatio: 0.56,
          coverArtRadius: 22,
          coverArtTopPad: 20,
          coverArtBottomPad: 80,
          coverNoArtPad: 70,
          coverSummaryFont: "italic 28px Georgia, serif",
          coverSummarySize: 28,
          coverSummaryLineH: 40,
          coverSummaryMaxY: pageH - 170,
          coverMetaFont: "500 24px -apple-system, BlinkMacSystemFont, sans-serif",
          coverMetaSize: 24,
          coverMetaY: pageH - 120,
          dedicationOrnamentFont: "400 48px Georgia, serif",
          dedicationEyebrowFont: "700 20px -apple-system, BlinkMacSystemFont, sans-serif",
          dedicationEyebrowSize: 20,
          dedicationBodyFont: "italic 40px Georgia, serif",
          dedicationBodySize: 40,
          dedicationBodyLineH: 58,
          dedicationSubFont: "500 21px -apple-system, BlinkMacSystemFont, sans-serif",
          dedicationSubSize: 21,
          chapterEyebrowY: 136,
          chapterEyebrowFont: "700 20px -apple-system, BlinkMacSystemFont, sans-serif",
          chapterEyebrowSize: 20,
          headingFont: "600 42px Georgia, serif",
          headingSize: 42,
          headingY: 190,
          headingLineH: 50,
          spreadArtRatio: 0.5625,
          spreadArtRadius: 18,
          spreadArtTopPad: 14,
          spreadArtBottomPad: 74,
          spreadNoArtPad: 28,
          bodyImgSize: 29,
          bodyImgLineH: 48,
          bodyTextSize: 32,
          bodyTextLineH: 52,
          maxTextY: pageH - 148,
          footerRuleY: pageH - 108,
          footerTextY: pageH - 72,
          footerFont: "500 21px -apple-system, BlinkMacSystemFont, sans-serif",
          footerSize: 21,
          backOrnamentFont: "400 54px Georgia, serif",
          backOrnamentOffset: 120,
          backTitleFont: "600 68px Georgia, serif",
          backTitleSize: 68,
          backTitleOffset: 20,
          backCreditFont: "italic 30px Georgia, serif",
          backCreditSize: 30,
          backCreditOffset: 52,
          guideOrnamentFont: "400 44px Georgia, serif",
          guideOrnamentY: 165,
          guideTitleFont: "600 60px Georgia, serif",
          guideTitleSize: 60,
          guideTitleY: 238,
          guideContHeaderY: 130,
          guideCardInset: 12,
          guideCardTopFirst: 286,
          guideCardTopCont: 152,
          guideCardBottomPad: 134,
          guideCardPadX: 42,
          guideStartYFirst: 336,
          guideStartYCont: 200,
          guideMaxY: pageH - 165,
          guideEyebrowFont: "700 20px system-ui, -apple-system, sans-serif",
          guideEyebrowSize: 20,
          guideEyebrowGap: 44,
          guideSubheadFont: "600 28px Georgia, serif",
          guideSubheadSize: 28,
          guideSubheadGap: 38,
          guideQFont: "400 24px Georgia, serif",
          guideQSize: 24,
          guideQGap: 34,
          guideBodyFont: "400 23px Georgia, serif",
          guideBodySize: 23,
          guideBodyGap: 33,
          guideSpacerSm: 6,
          guideSpacerMd: 8,
          guideSpacerLg: 16,
          guideCreditFont: "italic 25px Georgia, serif",
          guideCreditSize: 25,
          guideCreditY: pageH - 86,
        };
    const canvas = document.createElement("canvas");
    canvas.width = pageW;
    canvas.height = pageH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");

    // Expand any spread whose wrapped lines exceed available vertical space onto continuation pages
    const finalInteriorPages = [];
    for (const page of interiorPages) {
      const hasImg = Boolean(page.imgSrc);
      ctx.font = L.headingFont;
      const headingLines = page.showChapterHeading ? wrapCanvasText(ctx, page.heading, contentW) : [];
      const headingHeight = page.showChapterHeading ? headingLines.length * L.headingLineH : 0;
      const artHeight = hasImg
        ? Math.round(contentW * L.spreadArtRatio) + L.spreadArtTopPad + L.spreadArtBottomPad
        : L.spreadNoArtPad;
      const fontSize = hasImg ? L.bodyImgSize : L.bodyTextSize;
      const lineHeight = hasImg ? L.bodyImgLineH : L.bodyTextLineH;
      ctx.font = `400 ${fontSize}px Georgia, serif`;
      const allLines = wrapCanvasText(ctx, page.text, contentW);
      const firstStartY =
        (page.showChapterHeading ? L.headingY + headingHeight : L.chapterEyebrowY) + artHeight;
      const firstCapacity = Math.max(2, Math.floor((L.maxTextY - firstStartY) / lineHeight));
      const contStartY = L.chapterEyebrowY + L.spreadNoArtPad;
      const contCapacity = Math.max(4, Math.floor((L.maxTextY - contStartY) / L.bodyTextLineH));
      let offset = 0;
      let part = 0;
      while (offset < allLines.length || part === 0) {
        const cap = part === 0 ? firstCapacity : contCapacity;
        const slice = allLines.slice(offset, offset + cap);
        const showChapterHeading = part === 0 && page.showChapterHeading;
        finalInteriorPages.push({
          chapterNum: page.chapterNum,
          heading: showChapterHeading ? page.heading : "",
          showChapterHeading,
          imgSrc: part === 0 ? page.imgSrc : "",
          lines: slice,
        });
        offset += slice.length;
        part += 1;
        if (!slice.length) break;
      }
    }

    const lg = story?.learning_guide && typeof story.learning_guide === "object" ? story.learning_guide : null;
    const wonderQuestions = Array.isArray(lg?.wonder_questions)
      ? lg.wonder_questions.map((q) => String(q || "").trim()).filter(Boolean).slice(0, 3)
      : [];
    const storyWords = Array.isArray(lg?.story_words)
      ? lg.story_words
          .map((item) => ({
            word: String(item?.word || "").trim(),
            meaning: String(item?.meaning || "").trim(),
          }))
          .filter((item) => item.word && item.meaning)
          .slice(0, 3)
      : [];
    const handsOn = typeof lg?.hands_on_activity === "string" ? lg.hands_on_activity.trim() : "";
    const hasGuide = wonderQuestions.length > 0 || storyWords.length > 0 || Boolean(handsOn);

    const cardX = margin + L.guideCardInset;
    const cardW = pageW - (margin + L.guideCardInset) * 2;
    const textX = cardX + L.guideCardPadX;
    const textW = cardW - L.guideCardPadX * 2;
    const guideItems = [];
    if (hasGuide) {
      guideItems.push({
        text: "AFTER THE STORY · TALK & WONDER TOGETHER",
        font: L.guideEyebrowFont,
        color: "#a85a3b",
        fontSize: L.guideEyebrowSize,
        lineGap: L.guideEyebrowGap,
      });
      if (wonderQuestions.length) {
        guideItems.push({
          text: "See, Think & Wonder",
          font: L.guideSubheadFont,
          color: "#2d251e",
          fontSize: L.guideSubheadSize,
          lineGap: L.guideSubheadGap,
        });
        wonderQuestions.forEach((q) => {
          ctx.font = L.guideQFont;
          wrapCanvasText(ctx, `• ${q}`, textW).forEach((line) => {
            guideItems.push({
              text: line,
              font: L.guideQFont,
              color: "#3d332a",
              fontSize: L.guideQSize,
              lineGap: L.guideQGap,
            });
          });
          guideItems.push({ spacer: L.guideSpacerMd });
        });
        guideItems.push({ spacer: L.guideSpacerLg });
      }
      if (storyWords.length) {
        guideItems.push({
          text: "Story Words to Notice",
          font: L.guideSubheadFont,
          color: "#2d251e",
          fontSize: L.guideSubheadSize,
          lineGap: L.guideSubheadGap,
        });
        storyWords.forEach(({ word, meaning }) => {
          ctx.font = L.guideBodyFont;
          wrapCanvasText(ctx, `${word} — ${meaning}`, textW).forEach((line) => {
            guideItems.push({
              text: line,
              font: L.guideBodyFont,
              color: "#3d332a",
              fontSize: L.guideBodySize,
              lineGap: L.guideBodyGap,
            });
          });
          guideItems.push({ spacer: L.guideSpacerSm });
        });
        guideItems.push({ spacer: L.guideSpacerLg });
      }
      if (handsOn) {
        guideItems.push({
          text: "2-Minute Hands-On Moment",
          font: L.guideSubheadFont,
          color: "#2d251e",
          fontSize: L.guideSubheadSize,
          lineGap: L.guideSubheadGap,
        });
        ctx.font = L.guideBodyFont;
        wrapCanvasText(ctx, handsOn, textW).forEach((line) => {
          guideItems.push({
            text: line,
            font: L.guideBodyFont,
            color: "#3d332a",
            fontSize: L.guideBodySize,
            lineGap: L.guideBodyGap,
          });
        });
      }
    }

    const guidePages = [];
    if (hasGuide) {
      let pageIdx = 0;
      let cursorY = L.guideStartYFirst;
      let currentLines = [];
      for (const item of guideItems) {
        if (item.spacer) {
          cursorY += item.spacer;
          continue;
        }
        if (cursorY + item.lineGap > L.guideMaxY && currentLines.length > 0) {
          guidePages.push(currentLines);
          pageIdx += 1;
          currentLines = [];
          cursorY = L.guideStartYCont;
        }
        currentLines.push({ ...item, y: cursorY });
        cursorY += item.lineGap;
      }
      if (currentLines.length > 0 || pageIdx === 0) {
        guidePages.push(currentLines);
      }
    }

    const { totalPages, firstStoryPageNumber } = computePdfPageCounts({
      storyPageCount: finalInteriorPages.length,
      guidePageCount: hasGuide ? guidePages.length : 1,
      hasDedicationPage,
    });

    const paintPageBase = () => {
      ctx.fillStyle = "#fbf7ef";
      ctx.fillRect(0, 0, pageW, pageH);
      ctx.strokeStyle = "#e6dccb";
      ctx.lineWidth = L.borderWidth;
      ctx.strokeRect(spec.frameInset, spec.frameInset, pageW - spec.frameInset * 2, pageH - spec.frameInset * 2);
    };

    const jpegPages = [];
    const pushPage = async (textRuns, accessibleText) => {
      jpegPages.push({
        bytes: await canvasToJpegBytes(canvas),
        width: pageW,
        height: pageH,
        ptWidth: spec.ptWidth,
        ptHeight: spec.ptHeight,
        trimBox: spec.trimBox,
        textRuns,
        accessibleText,
      });
    };
    const centeredTextRun = (text, y, fontSize) => ({
      text,
      x: pageW / 2 - ctx.measureText(text).width / 2,
      y,
      fontSize,
    });

    // 1. Cover page
    paintPageBase();
    const coverTextRuns = [];
    ctx.textAlign = "center";
    ctx.fillStyle = "#a85a3b";
    ctx.font = L.eyebrowFont;
    ctx.fillText("STORYBOX STUDIO KEEPSAKE BOOK", pageW / 2, L.coverEyebrowY);
    coverTextRuns.push(centeredTextRun("STORYBOX STUDIO KEEPSAKE BOOK", L.coverEyebrowY, L.eyebrowSize));

    ctx.fillStyle = "#2d251e";
    ctx.font = L.coverTitleFont;
    const coverTitleLines = wrapCanvasText(ctx, title, contentW - (isSquare ? 80 : 40));
    let y = L.coverTitleY;
    for (const line of coverTitleLines) {
      ctx.fillText(line, pageW / 2, y);
      coverTextRuns.push(centeredTextRun(line, y, L.coverTitleSize));
      y += L.coverTitleLineH;
    }

    const coverImg = await loadImageForCanvas(coverImageSrc);
    if (coverImg) {
      const artW = contentW;
      const artH = Math.round(artW * L.coverArtRatio);
      drawRoundedImage(ctx, coverImg, margin, y + L.coverArtTopPad, artW, artH, L.coverArtRadius);
      y += artH + L.coverArtBottomPad;
    } else {
      y += L.coverNoArtPad;
    }

    if (summary) {
      ctx.fillStyle = "#5c5146";
      ctx.font = L.coverSummaryFont;
      const summaryLines = wrapCanvasText(ctx, summary, contentW - (isSquare ? 140 : 80));
      for (const line of summaryLines) {
        if (y > L.coverSummaryMaxY) break;
        if (line) {
          ctx.fillText(line, pageW / 2, y);
          coverTextRuns.push(centeredTextRun(line, y, L.coverSummarySize));
        }
        y += L.coverSummaryLineH;
      }
    }

    ctx.fillStyle = "#7a6d60";
    ctx.font = L.coverMetaFont;
    const coverMeta = `${minutes}-minute family picture book · ${finalInteriorPages.length} story ${finalInteriorPages.length === 1 ? "page" : "pages"} · ${totalPages} pages total`;
    ctx.fillText(coverMeta, pageW / 2, L.coverMetaY);
    coverTextRuns.push(centeredTextRun(coverMeta, L.coverMetaY, L.coverMetaSize));
    await pushPage(
      coverTextRuns,
      [title, summary, `${minutes}-minute family picture book`, `${totalPages} pages total`].filter(Boolean).join("\n")
    );

    // 1b. Optional Dedication page (right after Cover, before Story Page 1)
    if (hasDedicationPage) {
      paintPageBase();
      const dedTextRuns = [];
      const dedEyebrow = dedication ? "DEDICATION" : "KEEPSAKE EDITION";
      const dedBody = dedication || "Made with love for our family";
      const dedSubtitle = title.slice(0, 64);

      ctx.textAlign = "center";
      ctx.font = L.dedicationBodyFont;
      const dedLines = wrapCanvasText(ctx, dedBody, contentW - (isSquare ? 260 : 140));
      const blockHeight = dedLines.length * L.dedicationBodyLineH;
      const centerY = Math.round(pageH * 0.48);
      const startBodyY = Math.round(centerY - blockHeight / 2 + L.dedicationBodySize * 0.7);
      const ruleHalfW = isSquare ? 240 : 130;

      ctx.fillStyle = "#a85a3b";
      ctx.font = L.dedicationOrnamentFont;
      ctx.fillText("✦", pageW / 2, startBodyY - (isSquare ? 210 : 136));

      ctx.font = L.dedicationEyebrowFont;
      const eyebrowY = startBodyY - (isSquare ? 120 : 78);
      ctx.fillText(dedEyebrow, pageW / 2, eyebrowY);
      dedTextRuns.push(centeredTextRun(dedEyebrow, eyebrowY, L.dedicationEyebrowSize));

      ctx.strokeStyle = "#dfd4c3";
      ctx.lineWidth = L.ruleWidth;
      ctx.beginPath();
      ctx.moveTo(pageW / 2 - ruleHalfW, startBodyY - (isSquare ? 72 : 46));
      ctx.lineTo(pageW / 2 + ruleHalfW, startBodyY - (isSquare ? 72 : 46));
      ctx.stroke();

      ctx.fillStyle = "#2d251e";
      ctx.font = L.dedicationBodyFont;
      let dedY = startBodyY;
      for (const line of dedLines) {
        if (line) {
          ctx.fillText(line, pageW / 2, dedY);
          dedTextRuns.push(centeredTextRun(line, dedY, L.dedicationBodySize));
        }
        dedY += L.dedicationBodyLineH;
      }

      const bottomRuleY = dedY + (isSquare ? 24 : 16);
      ctx.strokeStyle = "#dfd4c3";
      ctx.lineWidth = L.ruleWidth;
      ctx.beginPath();
      ctx.moveTo(pageW / 2 - ruleHalfW, bottomRuleY);
      ctx.lineTo(pageW / 2 + ruleHalfW, bottomRuleY);
      ctx.stroke();

      ctx.fillStyle = "#7a6d60";
      ctx.font = L.dedicationSubFont;
      ctx.fillText(dedSubtitle, pageW / 2, L.footerTextY);
      dedTextRuns.push(centeredTextRun(dedSubtitle, L.footerTextY, L.dedicationSubSize));

      await pushPage(dedTextRuns, [dedEyebrow, dedBody, dedSubtitle].filter(Boolean).join("\n"));
    }

    // 2. Interior spread pages
    for (let idx = 0; idx < finalInteriorPages.length; idx += 1) {
      const page = finalInteriorPages[idx];
      paintPageBase();
      const pageTextRuns = [];
      ctx.textAlign = "left";
      let cursorY = L.chapterEyebrowY;
      if (page.showChapterHeading) {
        ctx.fillStyle = "#a85a3b";
        ctx.font = L.chapterEyebrowFont;
        ctx.fillText(`CHAPTER ${page.chapterNum}`, margin, L.chapterEyebrowY);
        pageTextRuns.push({
          text: `CHAPTER ${page.chapterNum}`,
          x: margin,
          y: L.chapterEyebrowY,
          fontSize: L.chapterEyebrowSize,
        });

        ctx.fillStyle = "#2d251e";
        ctx.font = L.headingFont;
        const headingLines = wrapCanvasText(ctx, page.heading, contentW);
        cursorY = L.headingY;
        for (const line of headingLines) {
          ctx.fillText(line, margin, cursorY);
          pageTextRuns.push({ text: line, x: margin, y: cursorY, fontSize: L.headingSize });
          cursorY += L.headingLineH;
        }
      }

      const spreadImg = page.imgSrc ? await loadImageForCanvas(page.imgSrc) : null;
      if (spreadImg) {
        const artW = contentW;
        const artH = Math.round(artW * L.spreadArtRatio);
        drawRoundedImage(ctx, spreadImg, margin, cursorY + L.spreadArtTopPad, artW, artH, L.spreadArtRadius);
        cursorY += artH + L.spreadArtBottomPad;
      } else {
        cursorY += L.spreadNoArtPad;
      }

      ctx.fillStyle = "#2d251e";
      const fontSize = spreadImg ? L.bodyImgSize : L.bodyTextSize;
      const lineHeight = spreadImg ? L.bodyImgLineH : L.bodyTextLineH;
      ctx.font = `400 ${fontSize}px Georgia, serif`;
      for (const line of page.lines) {
        if (line) {
          ctx.fillText(line, margin, cursorY);
          pageTextRuns.push({ text: line, x: margin, y: cursorY, fontSize });
          cursorY += lineHeight;
        } else {
          cursorY += Math.round(lineHeight * 0.6);
        }
      }

      ctx.strokeStyle = "#e6dccb";
      ctx.lineWidth = L.ruleWidth;
      ctx.beginPath();
      ctx.moveTo(margin, L.footerRuleY);
      ctx.lineTo(pageW - margin, L.footerRuleY);
      ctx.stroke();

      ctx.fillStyle = "#7a6d60";
      ctx.font = L.footerFont;
      ctx.textAlign = "left";
      const footerTitle = title.slice(0, 52);
      ctx.fillText(footerTitle, margin, L.footerTextY);
      pageTextRuns.push({ text: footerTitle, x: margin, y: L.footerTextY, fontSize: L.footerSize });
      ctx.textAlign = "right";
      const pageNumber = `Page ${idx + firstStoryPageNumber} of ${totalPages}`;
      ctx.fillText(pageNumber, pageW - margin, L.footerTextY);
      pageTextRuns.push({
        text: pageNumber,
        x: pageW - margin - ctx.measureText(pageNumber).width,
        y: L.footerTextY,
        fontSize: L.footerSize,
      });

      await pushPage(
        pageTextRuns,
        [`Chapter ${page.chapterNum}`, page.heading, ...page.lines].filter(Boolean).join("\n")
      );
    }

    // 3. Back page(s) ("The End" + optional After-the-Story Wonder Guide with overflow continuation)
    if (!hasGuide) {
      paintPageBase();
      const backTextRuns = [];
      ctx.textAlign = "center";
      ctx.fillStyle = "#a85a3b";
      ctx.font = L.backOrnamentFont;
      ctx.fillText("✦", pageW / 2, pageH / 2 - L.backOrnamentOffset);
      ctx.fillStyle = "#2d251e";
      ctx.font = L.backTitleFont;
      ctx.fillText("The End", pageW / 2, pageH / 2 - L.backTitleOffset);
      backTextRuns.push(centeredTextRun("The End", pageH / 2 - L.backTitleOffset, L.backTitleSize));
      ctx.fillStyle = "#6e6154";
      ctx.font = L.backCreditFont;
      ctx.fillText("Made privately for our family with Storybox Studio", pageW / 2, pageH / 2 + L.backCreditOffset);
      backTextRuns.push(
        centeredTextRun(
          "Made privately for our family with Storybox Studio",
          pageH / 2 + L.backCreditOffset,
          L.backCreditSize
        )
      );
      await pushPage(backTextRuns, "The End\nMade privately for our family with Storybox Studio");
    } else {
      for (let gpIdx = 0; gpIdx < guidePages.length; gpIdx += 1) {
        paintPageBase();
        const backTextRuns = [];
        const backLinesForA11y = [];
        if (gpIdx === 0) {
          ctx.textAlign = "center";
          ctx.fillStyle = "#a85a3b";
          ctx.font = L.guideOrnamentFont;
          ctx.fillText("✦", pageW / 2, L.guideOrnamentY);
          ctx.fillStyle = "#2d251e";
          ctx.font = L.guideTitleFont;
          ctx.fillText("The End", pageW / 2, L.guideTitleY);
          backTextRuns.push(centeredTextRun("The End", L.guideTitleY, L.guideTitleSize));
          backLinesForA11y.push("The End");
        } else {
          ctx.textAlign = "left";
          ctx.fillStyle = "#a85a3b";
          ctx.font = L.guideEyebrowFont;
          const contHeader = "TALK & WONDER TOGETHER (CONTINUED)";
          ctx.fillText(contHeader, cardX, L.guideContHeaderY);
          backTextRuns.push({ text: contHeader, x: cardX, y: L.guideContHeaderY, fontSize: L.guideEyebrowSize });
          backLinesForA11y.push(contHeader);
        }

        const cardTop = gpIdx === 0 ? L.guideCardTopFirst : L.guideCardTopCont;
        const cardH = pageH - cardTop - L.guideCardBottomPad;
        ctx.fillStyle = "rgba(255, 250, 241, 0.92)";
        ctx.strokeStyle = "rgba(168, 90, 59, 0.25)";
        ctx.lineWidth = L.ruleWidth;
        ctx.fillRect(cardX, cardTop, cardW, cardH);
        ctx.strokeRect(cardX, cardTop, cardW, cardH);

        for (const item of guidePages[gpIdx]) {
          ctx.textAlign = "left";
          ctx.font = item.font;
          ctx.fillStyle = item.color;
          ctx.fillText(item.text, textX, item.y);
          backTextRuns.push({ text: item.text, x: textX, y: item.y, fontSize: item.fontSize });
          backLinesForA11y.push(item.text);
        }

        ctx.textAlign = "center";
        ctx.fillStyle = "#6e6154";
        ctx.font = L.guideCreditFont;
        ctx.fillText("Made privately for our family with Storybox Studio", pageW / 2, L.guideCreditY);
        backTextRuns.push(
          centeredTextRun("Made privately for our family with Storybox Studio", L.guideCreditY, L.guideCreditSize)
        );
        backLinesForA11y.push("Made privately for our family with Storybox Studio");

        await pushPage(backTextRuns, backLinesForA11y.join("\n"));
      }
    }

    const pdfBytes = buildPdfFromJpegPages(jpegPages);
    return new Blob([pdfBytes], { type: "application/pdf" });
  }

  const api = {
    MAX_PDF_DEDICATION_LENGTH,
    PDF_FORMATS,
    getPdfFormatSpec,
    sanitizePdfDedication,
    shouldIncludeDedicationPage,
    computePdfPageCounts,
    splitReadAlongSentences,
    computeSentenceTimings,
    activeSentenceIndexAtTime,
    buildPrintableBookHtml,
    buildPdfFromJpegPages,
    renderStorybookPdfBlob,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.StoryboxBookReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
