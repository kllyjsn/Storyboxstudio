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

      offsets[pageObj] = offset;
      pushStr(
        `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 ${imageObj} 0 R >> /Font << /F1 ${fontObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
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
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(candidate).width > maxWidth) {
          lines.push(line);
          line = word;
        } else {
          line = candidate;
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

  async function renderStorybookPdfBlob(story, spreads, imageSources = []) {
    if (typeof document === "undefined") {
      throw new Error("PDF rendering requires a browser canvas.");
    }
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
    list.forEach((spread, idx) => {
      const imgSrc = safeImages[idx] || "";
      const chapterNum = Number.isInteger(spread.chapterIndex) ? spread.chapterIndex + 1 : idx + 1;
      const heading = spread.chapterTitle || `Chapter ${chapterNum}`;
      const chunks = paginateTextForPrint(spread.text || "", imgSrc ? 520 : 1050, 1050);
      chunks.forEach((chunk, chunkIdx) => {
        interiorPages.push({
          chapterNum,
          heading: chunkIdx === 0 ? heading : `${heading} (continued)`,
          imgSrc: chunkIdx === 0 ? imgSrc : "",
          text: chunk,
        });
      });
    });

    const pageW = 1275;
    const pageH = 1650;
    const margin = 104;
    const contentW = pageW - margin * 2;
    const canvas = document.createElement("canvas");
    canvas.width = pageW;
    canvas.height = pageH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");

    // Expand any spread whose wrapped lines exceed available vertical space onto continuation pages
    const finalInteriorPages = [];
    for (const page of interiorPages) {
      const hasImg = Boolean(page.imgSrc);
      ctx.font = "600 42px Georgia, serif";
      const headingLines = wrapCanvasText(ctx, page.heading, contentW);
      const headingHeight = headingLines.length * 50;
      const artHeight = hasImg ? Math.round(contentW * 0.5625) + 88 : 28;
      const fontSize = hasImg ? 29 : 32;
      const lineHeight = hasImg ? 48 : 52;
      ctx.font = `400 ${fontSize}px Georgia, serif`;
      const allLines = wrapCanvasText(ctx, page.text, contentW);
      const maxTextY = pageH - 148;
      const firstStartY = 190 + headingHeight + artHeight;
      const firstCapacity = Math.max(2, Math.floor((maxTextY - firstStartY) / lineHeight));
      const contStartY = 190 + 50 + 28;
      const contCapacity = Math.max(4, Math.floor((maxTextY - contStartY) / 52));
      let offset = 0;
      let part = 0;
      while (offset < allLines.length || part === 0) {
        const cap = part === 0 ? firstCapacity : contCapacity;
        const slice = allLines.slice(offset, offset + cap);
        finalInteriorPages.push({
          chapterNum: page.chapterNum,
          heading: part === 0 ? page.heading : `${page.heading.replace(/ \(continued\)$/, "")} (continued)`,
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

    const cardX = margin + 12;
    const cardW = pageW - (margin + 12) * 2;
    const textX = cardX + 42;
    const textW = cardW - 84;
    const guideItems = [];
    if (hasGuide) {
      guideItems.push({
        text: "AFTER THE STORY · TALK & WONDER TOGETHER",
        font: "700 20px system-ui, -apple-system, sans-serif",
        color: "#a85a3b",
        fontSize: 20,
        lineGap: 44,
      });
      if (wonderQuestions.length) {
        guideItems.push({
          text: "See, Think & Wonder",
          font: "600 28px Georgia, serif",
          color: "#2d251e",
          fontSize: 28,
          lineGap: 38,
        });
        wonderQuestions.forEach((q) => {
          ctx.font = "400 24px Georgia, serif";
          wrapCanvasText(ctx, `• ${q}`, textW).forEach((line) => {
            guideItems.push({
              text: line,
              font: "400 24px Georgia, serif",
              color: "#3d332a",
              fontSize: 24,
              lineGap: 34,
            });
          });
          guideItems.push({ spacer: 8 });
        });
        guideItems.push({ spacer: 16 });
      }
      if (storyWords.length) {
        guideItems.push({
          text: "Story Words to Notice",
          font: "600 28px Georgia, serif",
          color: "#2d251e",
          fontSize: 28,
          lineGap: 38,
        });
        storyWords.forEach(({ word, meaning }) => {
          ctx.font = "400 23px Georgia, serif";
          wrapCanvasText(ctx, `${word} — ${meaning}`, textW).forEach((line) => {
            guideItems.push({
              text: line,
              font: "400 23px Georgia, serif",
              color: "#3d332a",
              fontSize: 23,
              lineGap: 33,
            });
          });
          guideItems.push({ spacer: 6 });
        });
        guideItems.push({ spacer: 16 });
      }
      if (handsOn) {
        guideItems.push({
          text: "2-Minute Hands-On Moment",
          font: "600 28px Georgia, serif",
          color: "#2d251e",
          fontSize: 28,
          lineGap: 38,
        });
        ctx.font = "400 23px Georgia, serif";
        wrapCanvasText(ctx, handsOn, textW).forEach((line) => {
          guideItems.push({
            text: line,
            font: "400 23px Georgia, serif",
            color: "#3d332a",
            fontSize: 23,
            lineGap: 33,
          });
        });
      }
    }

    const guidePages = [];
    if (hasGuide) {
      let pageIdx = 0;
      let cursorY = 336;
      let currentLines = [];
      const maxY = pageH - 165;
      for (const item of guideItems) {
        if (item.spacer) {
          cursorY += item.spacer;
          continue;
        }
        if (cursorY + item.lineGap > maxY && currentLines.length > 0) {
          guidePages.push(currentLines);
          pageIdx += 1;
          currentLines = [];
          cursorY = 200;
        }
        currentLines.push({ ...item, y: cursorY });
        cursorY += item.lineGap;
      }
      if (currentLines.length > 0 || pageIdx === 0) {
        guidePages.push(currentLines);
      }
    }

    const totalPages = finalInteriorPages.length + 1 + (hasGuide ? guidePages.length : 1);

    const paintPageBase = () => {
      ctx.fillStyle = "#fbf7ef";
      ctx.fillRect(0, 0, pageW, pageH);
      ctx.strokeStyle = "#e6dccb";
      ctx.lineWidth = 3;
      ctx.strokeRect(42, 42, pageW - 84, pageH - 84);
    };

    const jpegPages = [];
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
    ctx.font = "700 22px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("STORYBOX STUDIO KEEPSAKE BOOK", pageW / 2, 170);
    coverTextRuns.push(centeredTextRun("STORYBOX STUDIO KEEPSAKE BOOK", 170, 22));

    ctx.fillStyle = "#2d251e";
    ctx.font = "600 58px Georgia, serif";
    const coverTitleLines = wrapCanvasText(ctx, title, contentW - 40);
    let y = 260;
    for (const line of coverTitleLines) {
      ctx.fillText(line, pageW / 2, y);
      coverTextRuns.push(centeredTextRun(line, y, 58));
      y += 68;
    }

    const coverImg = await loadImageForCanvas(coverImageSrc);
    if (coverImg) {
      const artW = contentW;
      const artH = Math.round(artW * 0.56);
      drawRoundedImage(ctx, coverImg, margin, y + 20, artW, artH, 22);
      y += artH + 80;
    } else {
      y += 70;
    }

    if (summary) {
      ctx.fillStyle = "#5c5146";
      ctx.font = "italic 28px Georgia, serif";
      const summaryLines = wrapCanvasText(ctx, summary, contentW - 80);
      for (const line of summaryLines) {
        if (y > pageH - 170) break;
        if (line) {
          ctx.fillText(line, pageW / 2, y);
          coverTextRuns.push(centeredTextRun(line, y, 28));
        }
        y += 40;
      }
    }

    ctx.fillStyle = "#7a6d60";
    ctx.font = "500 24px -apple-system, BlinkMacSystemFont, sans-serif";
    const coverMeta = `${minutes}-minute family picture book · ${finalInteriorPages.length} story ${finalInteriorPages.length === 1 ? "page" : "pages"} · ${totalPages} pages total`;
    ctx.fillText(coverMeta, pageW / 2, pageH - 120);
    coverTextRuns.push(centeredTextRun(coverMeta, pageH - 120, 24));
    jpegPages.push({
      bytes: await canvasToJpegBytes(canvas),
      width: pageW,
      height: pageH,
      textRuns: coverTextRuns,
      accessibleText: [title, summary, `${minutes}-minute family picture book`, `${totalPages} pages total`]
        .filter(Boolean)
        .join("\n"),
    });

    // 2. Interior spread pages
    for (let idx = 0; idx < finalInteriorPages.length; idx += 1) {
      const page = finalInteriorPages[idx];
      paintPageBase();
      const pageTextRuns = [];
      ctx.textAlign = "left";
      ctx.fillStyle = "#a85a3b";
      ctx.font = "700 20px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(`CHAPTER ${page.chapterNum}`, margin, 136);
      pageTextRuns.push({ text: `CHAPTER ${page.chapterNum}`, x: margin, y: 136, fontSize: 20 });

      ctx.fillStyle = "#2d251e";
      ctx.font = "600 42px Georgia, serif";
      const headingLines = wrapCanvasText(ctx, page.heading, contentW);
      let cursorY = 190;
      for (const line of headingLines) {
        ctx.fillText(line, margin, cursorY);
        pageTextRuns.push({ text: line, x: margin, y: cursorY, fontSize: 42 });
        cursorY += 50;
      }

      const spreadImg = page.imgSrc ? await loadImageForCanvas(page.imgSrc) : null;
      if (spreadImg) {
        const artW = contentW;
        const artH = Math.round(artW * 0.5625);
        drawRoundedImage(ctx, spreadImg, margin, cursorY + 14, artW, artH, 18);
        cursorY += artH + 74;
      } else {
        cursorY += 28;
      }

      ctx.fillStyle = "#2d251e";
      const fontSize = spreadImg ? 29 : 32;
      const lineHeight = spreadImg ? 48 : 52;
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
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(margin, pageH - 108);
      ctx.lineTo(pageW - margin, pageH - 108);
      ctx.stroke();

      ctx.fillStyle = "#7a6d60";
      ctx.font = "500 21px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "left";
      const footerTitle = title.slice(0, 52);
      ctx.fillText(footerTitle, margin, pageH - 72);
      pageTextRuns.push({ text: footerTitle, x: margin, y: pageH - 72, fontSize: 21 });
      ctx.textAlign = "right";
      const pageNumber = `Page ${idx + 2} of ${totalPages}`;
      ctx.fillText(pageNumber, pageW - margin, pageH - 72);
      pageTextRuns.push({
        text: pageNumber,
        x: pageW - margin - ctx.measureText(pageNumber).width,
        y: pageH - 72,
        fontSize: 21,
      });

      jpegPages.push({
        bytes: await canvasToJpegBytes(canvas),
        width: pageW,
        height: pageH,
        textRuns: pageTextRuns,
        accessibleText: [`Chapter ${page.chapterNum}`, page.heading, ...page.lines].filter(Boolean).join("\n"),
      });
    }

    // 3. Back page(s) ("The End" + optional After-the-Story Wonder Guide with overflow continuation)
    if (!hasGuide) {
      paintPageBase();
      const backTextRuns = [];
      ctx.textAlign = "center";
      ctx.fillStyle = "#a85a3b";
      ctx.font = "400 54px Georgia, serif";
      ctx.fillText("✦", pageW / 2, pageH / 2 - 120);
      ctx.fillStyle = "#2d251e";
      ctx.font = "600 68px Georgia, serif";
      ctx.fillText("The End", pageW / 2, pageH / 2 - 20);
      backTextRuns.push(centeredTextRun("The End", pageH / 2 - 20, 68));
      ctx.fillStyle = "#6e6154";
      ctx.font = "italic 30px Georgia, serif";
      ctx.fillText("Made privately for our family with Storybox Studio", pageW / 2, pageH / 2 + 52);
      backTextRuns.push(
        centeredTextRun("Made privately for our family with Storybox Studio", pageH / 2 + 52, 30)
      );
      jpegPages.push({
        bytes: await canvasToJpegBytes(canvas),
        width: pageW,
        height: pageH,
        textRuns: backTextRuns,
        accessibleText: "The End\nMade privately for our family with Storybox Studio",
      });
    } else {
      for (let gpIdx = 0; gpIdx < guidePages.length; gpIdx += 1) {
        paintPageBase();
        const backTextRuns = [];
        const backLinesForA11y = [];
        if (gpIdx === 0) {
          ctx.textAlign = "center";
          ctx.fillStyle = "#a85a3b";
          ctx.font = "400 44px Georgia, serif";
          ctx.fillText("✦", pageW / 2, 165);
          ctx.fillStyle = "#2d251e";
          ctx.font = "600 60px Georgia, serif";
          ctx.fillText("The End", pageW / 2, 238);
          backTextRuns.push(centeredTextRun("The End", 238, 60));
          backLinesForA11y.push("The End");
        } else {
          ctx.textAlign = "left";
          ctx.fillStyle = "#a85a3b";
          ctx.font = "700 20px system-ui, -apple-system, sans-serif";
          const contHeader = "TALK & WONDER TOGETHER (CONTINUED)";
          ctx.fillText(contHeader, cardX, 130);
          backTextRuns.push({ text: contHeader, x: cardX, y: 130, fontSize: 20 });
          backLinesForA11y.push(contHeader);
        }

        const cardTop = gpIdx === 0 ? 286 : 152;
        const cardH = pageH - cardTop - 134;
        ctx.fillStyle = "rgba(255, 250, 241, 0.92)";
        ctx.strokeStyle = "rgba(168, 90, 59, 0.25)";
        ctx.lineWidth = 2;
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
        ctx.font = "italic 25px Georgia, serif";
        ctx.fillText("Made privately for our family with Storybox Studio", pageW / 2, pageH - 86);
        backTextRuns.push(
          centeredTextRun("Made privately for our family with Storybox Studio", pageH - 86, 25)
        );
        backLinesForA11y.push("Made privately for our family with Storybox Studio");

        jpegPages.push({
          bytes: await canvasToJpegBytes(canvas),
          width: pageW,
          height: pageH,
          textRuns: backTextRuns,
          accessibleText: backLinesForA11y.join("\n"),
        });
      }
    }

    const pdfBytes = buildPdfFromJpegPages(jpegPages);
    return new Blob([pdfBytes], { type: "application/pdf" });
  }

  const api = {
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
