(() => {
  const MOOD_PROFILES = {
    lullaby: {
      id: "lullaby",
      label: "Twilight Lullaby",
      tempoBpm: 66,
      scaleHz: [174.61, 196.0, 220.0, 261.63, 293.66, 349.23, 392.0, 440.0, 523.25],
      padChords: [
        [174.61, 220.0, 261.63],
        [146.83, 220.0, 293.66],
        [130.81, 196.0, 261.63],
        [174.61, 220.0, 261.63],
      ],
      particleKind: "stardust",
      tint: "rgba(32, 42, 82, 0.24)",
    },
    winter: {
      id: "winter",
      label: "Snowfall Music Box",
      tempoBpm: 72,
      scaleHz: [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25],
      padChords: [
        [130.81, 196.0, 261.63],
        [164.81, 246.94, 329.63],
        [174.61, 220.0, 261.63],
        [196.0, 246.94, 293.66],
      ],
      particleKind: "snow",
      tint: "rgba(180, 212, 245, 0.14)",
    },
    adventure: {
      id: "adventure",
      label: "Storybook Adventure",
      tempoBpm: 84,
      scaleHz: [196.0, 220.0, 246.94, 293.66, 329.63, 392.0, 440.0, 493.88, 587.33],
      padChords: [
        [196.0, 246.94, 293.66],
        [164.81, 196.0, 246.94],
        [130.81, 196.0, 261.63],
        [146.83, 220.0, 293.66],
      ],
      particleKind: "sunbeams",
      tint: "rgba(255, 222, 160, 0.12)",
    },
    meadow: {
      id: "meadow",
      label: "Golden Meadow",
      tempoBpm: 74,
      scaleHz: [146.83, 164.81, 185.0, 220.0, 246.94, 293.66, 329.63, 369.99, 440.0],
      padChords: [
        [146.83, 185.0, 220.0],
        [196.0, 246.94, 293.66],
        [164.81, 196.0, 246.94],
        [146.83, 220.0, 293.66],
      ],
      particleKind: "fireflies",
      tint: "rgba(255, 218, 148, 0.11)",
    },
  };

  function inferStoryMood(story) {
    const text = [
      story?.title || "",
      story?.summary || "",
      story?.visual_bible || "",
      ...(Array.isArray(story?.chapters) ? story.chapters.map((c) => `${c?.title || ""} ${c?.text || ""}`) : []),
    ]
      .join(" ")
      .toLowerCase();

    if (/\b(snow|winter|frost|icy|glacier|snowflake|blizzard|polar|sled)\b/.test(text)) {
      return MOOD_PROFILES.winter;
    }
    if (/\b(bedtime|moon|stars|starlight|sleepy|dream|twilight|lantern|night|lullaby|owl|firefl)\b/.test(text)) {
      return MOOD_PROFILES.lullaby;
    }
    if (/\b(boat|river|ocean|sea|sail|island|dragon|quest|voyage|fly|flying|ship|pirate|mountain|treasure)\b/.test(text)) {
      return MOOD_PROFILES.adventure;
    }
    return MOOD_PROFILES.meadow;
  }

  function createParticleField(moodOrId, count = 28) {
    const profile = typeof moodOrId === "string" ? MOOD_PROFILES[moodOrId] || MOOD_PROFILES.meadow : moodOrId || MOOD_PROFILES.meadow;
    const particles = [];
    for (let i = 0; i < count; i += 1) {
      const seed = (i + 1) * 9301 + 49297;
      const r1 = ((seed % 233280) / 233280);
      const r2 = (((seed * 7) % 233280) / 233280);
      const r3 = (((seed * 13) % 233280) / 233280);
      const r4 = (((seed * 19) % 233280) / 233280);
      particles.push({
        x: r1,
        y: r2,
        size: 1.8 + r3 * 4.2,
        speedX: (r4 - 0.5) * 0.018,
        speedY: profile.particleKind === "snow" ? 0.025 + r3 * 0.035 : -(0.008 + r3 * 0.016),
        phase: r2 * Math.PI * 2,
        twinkleSpeed: 0.9 + r4 * 1.8,
      });
    }
    return particles;
  }

  function drawAtmosphericParticles(ctx, width, height, particles, timeSec, moodOrId) {
    if (!ctx || !width || !height || !Array.isArray(particles)) return;
    const profile = typeof moodOrId === "string" ? MOOD_PROFILES[moodOrId] || MOOD_PROFILES.meadow : moodOrId || MOOD_PROFILES.meadow;
    ctx.save();

    if (profile.particleKind === "sunbeams") {
      const shimmer = 0.055 + Math.sin(timeSec * 0.55) * 0.02;
      const grad = ctx.createLinearGradient(0, 0, width * 0.72, height * 0.85);
      grad.addColorStop(0, `rgba(255, 244, 204, ${shimmer.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(255, 232, 170, ${(shimmer * 0.45).toFixed(3)})`);
      grad.addColorStop(1, "rgba(255, 232, 170, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      const rawX = p.x + p.speedX * timeSec + Math.sin(timeSec * 0.7 + p.phase) * 0.014;
      const rawY = p.y + p.speedY * timeSec;
      const x = (((rawX % 1) + 1) % 1) * width;
      const y = (((rawY % 1) + 1) % 1) * height;
      const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(timeSec * p.twinkleSpeed + p.phase));

      if (profile.particleKind === "snow") {
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.42 + pulse * 0.4).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 0.9, 0, Math.PI * 2);
        ctx.fill();
      } else if (profile.particleKind === "stardust") {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, p.size * 3.2);
        glow.addColorStop(0, `rgba(255, 246, 202, ${(0.75 * pulse).toFixed(3)})`);
        glow.addColorStop(0.45, `rgba(255, 224, 148, ${(0.28 * pulse).toFixed(3)})`);
        glow.addColorStop(1, "rgba(255, 224, 148, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, p.size * 2.8);
        glow.addColorStop(0, `rgba(255, 240, 178, ${(0.62 * pulse).toFixed(3)})`);
        glow.addColorStop(0.5, `rgba(255, 210, 118, ${(0.22 * pulse).toFixed(3)})`);
        glow.addColorStop(1, "rgba(255, 210, 118, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function easeInOutSine(t) {
    const clamped = Math.max(0, Math.min(1, t));
    return -(Math.cos(Math.PI * clamped) - 1) / 2;
  }

  function computeWatercolorShotTransform(width, height, beatIndex, localProgress, spreadIndex, settleToFullFrame = false) {
    const eased = easeInOutSine(localProgress);
    const dir = (Math.abs(Number(spreadIndex) || 0) % 2 === 0) ? 1 : -1;
    const focalX = ((Math.abs(Number(spreadIndex) || 0) % 3) - 1) * 0.032 * width;
    const focalY = (((Math.abs(Number(spreadIndex) || 0) + 1) % 3) - 1) * 0.022 * height;

    if (beatIndex === 0) {
      return {
        scale: 1.01 + eased * 0.07,
        offsetX: (eased - 0.5) * -0.022 * dir * width,
        offsetY: (eased - 0.5) * -0.012 * height,
      };
    }
    if (beatIndex === 1) {
      return {
        scale: 1.15 + eased * 0.06,
        offsetX: focalX + (eased - 0.5) * 0.028 * dir * width,
        offsetY: focalY + Math.sin(eased * Math.PI) * -0.014 * height,
      };
    }
    const endScale = settleToFullFrame ? 1.0 : 1.03;
    const endFactor = settleToFullFrame ? (1 - eased) : 1;
    return {
      scale: 1.09 - eased * (1.09 - endScale),
      offsetX: (0.5 - eased) * 0.026 * dir * width * endFactor,
      offsetY: (eased - 0.5) * 0.016 * height * endFactor,
    };
  }

  function drawTransformedSource(ctx, width, height, source, transform, alpha) {
    if (!ctx || !source || alpha <= 0) return;
    const drawW = width * transform.scale;
    const drawH = height * transform.scale;
    const dx = (width - drawW) / 2 + transform.offsetX;
    const dy = (height - drawH) / 2 + transform.offsetY;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.drawImage(source, dx, dy, drawW, drawH);
    ctx.restore();
  }

  function drawLivingWatercolorFrame(ctx, width, height, source, progress, spreadIndex, alpha = 1, options = {}) {
    if (!ctx || !source || alpha <= 0) return;
    const clampedProgress = Math.max(0, Math.min(1, Number(progress) || 0));
    const durationSec = Number(options?.durationSec) || 0;
    const settleToFullFrame = Boolean(options?.settleToFullFrame);

    if (durationSec >= 12) {
      const cuts = [0, 0.34, 0.68, 1];
      const dissolveFrac = Math.min(0.09, 0.75 / Math.max(12, durationSec));
      let beat = 0;
      if (clampedProgress >= cuts[2]) beat = 2;
      else if (clampedProgress >= cuts[1]) beat = 1;
      const beatStart = cuts[beat];
      const beatEnd = cuts[beat + 1];
      const localProgress = (clampedProgress - beatStart) / Math.max(0.001, beatEnd - beatStart);
      const currentTransform = computeWatercolorShotTransform(
        width,
        height,
        beat,
        localProgress,
        spreadIndex,
        settleToFullFrame && beat === 2
      );

      if (beat > 0 && clampedProgress - beatStart < dissolveFrac) {
        const mix = easeInOutSine((clampedProgress - beatStart) / Math.max(0.001, dissolveFrac));
        const prevTransform = computeWatercolorShotTransform(width, height, beat - 1, 1, spreadIndex, false);
        drawTransformedSource(ctx, width, height, source, prevTransform, alpha * (1 - mix));
        drawTransformedSource(ctx, width, height, source, currentTransform, alpha * mix);
        return;
      }
      drawTransformedSource(ctx, width, height, source, currentTransform, alpha);
      return;
    }

    const eased = easeInOutSine(clampedProgress);
    const move = Math.abs(Number(spreadIndex) || 0) % 4;
    let scale = 1.04;
    let offsetX = 0;
    let offsetY = 0;

    if (move === 0) {
      scale = 1.03 + eased * 0.09;
      offsetX = (eased - 0.5) * -0.025 * width;
      offsetY = (eased - 0.5) * -0.015 * height;
    } else if (move === 1) {
      scale = 1.09;
      offsetX = (eased - 0.5) * 0.055 * width;
      offsetY = Math.sin(eased * Math.PI) * -0.012 * height;
    } else if (move === 2) {
      scale = 1.08 + Math.sin(eased * Math.PI) * 0.03;
      offsetX = (0.5 - eased) * 0.03 * width;
      offsetY = (0.5 - eased) * 0.04 * height;
    } else {
      scale = 1.11 - eased * 0.08;
      offsetX = (0.5 - eased) * 0.02 * width;
      offsetY = (eased - 0.5) * 0.018 * height;
    }

    if (settleToFullFrame && clampedProgress > 0.65) {
      const settle = easeInOutSine((clampedProgress - 0.65) / 0.35);
      scale = scale + (1.0 - scale) * settle;
      offsetX *= 1 - settle;
      offsetY *= 1 - settle;
    }

    drawTransformedSource(ctx, width, height, source, { scale, offsetX, offsetY }, alpha);
  }

  function drawSceneTransition(ctx, width, height, drawPrev, drawNext, progress, spreadIndex = 0) {
    const t = easeInOutSine(Math.max(0, Math.min(1, Number(progress) || 0)));
    const dir = (Math.abs(Number(spreadIndex) || 0) % 2 === 0) ? 1 : -1;
    const shift = Math.round(width * 0.028);

    ctx.save();
    ctx.translate(-dir * shift * t, 0);
    drawPrev(1 - t * 0.85);
    ctx.restore();

    ctx.save();
    ctx.translate(dir * shift * (1 - t), 0);
    drawNext(t);
    ctx.restore();

    // Subtle warm watercolor-paper wash peaking at midpoint to bind the cut organically
    const washAlpha = Math.sin(t * Math.PI) * 0.22;
    if (washAlpha > 0.005) {
      ctx.save();
      const grad = ctx.createRadialGradient(width / 2, height / 2, width * 0.1, width / 2, height / 2, width * 0.72);
      grad.addColorStop(0, `rgba(255, 246, 228, ${washAlpha.toFixed(3)})`);
      grad.addColorStop(1, `rgba(244, 232, 208, ${(washAlpha * 0.65).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const next = `${current} ${words[i]}`;
      if (ctx.measureText(next).width <= maxWidth) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
    return lines;
  }

  function drawWatercolorFilmGrade(ctx, width, height, moodOrId, timeSec = 0) {
    if (!ctx || !width || !height) return;
    const profile =
      typeof moodOrId === "string"
        ? MOOD_PROFILES[moodOrId] || MOOD_PROFILES.meadow
        : moodOrId || MOOD_PROFILES.meadow;
    ctx.save();
    const vignette = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.34,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(22, 17, 13, 0.24)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const breathe = 0.045 + Math.sin((Number(timeSec) || 0) * 0.45) * 0.012;
    const rim = ctx.createLinearGradient(0, 0, width, height);
    rim.addColorStop(0, profile.tint || `rgba(255, 224, 168, ${breathe.toFixed(3)})`);
    rim.addColorStop(0.55, "rgba(255, 248, 232, 0)");
    rim.addColorStop(1, `rgba(255, 238, 204, ${breathe.toFixed(3)})`);
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  function drawChapterBanner(ctx, width, height, chapterNumber, chapterTitle, alpha = 1) {
    if (!ctx || !width || !height || alpha <= 0.01) return;
    const safeTitle = String(chapterTitle || "").trim();
    if (!safeTitle) return;
    const safeAlpha = Math.max(0, Math.min(1, Number(alpha) || 0));
    const label = `CHAPTER ${Math.max(1, Number(chapterNumber) || 1)}`;
    const padX = Math.round(width * 0.022);
    const padY = Math.round(height * 0.018);
    const boxX = Math.round(width * 0.042);
    const boxBottom = Math.round(height * 0.935);
    const kickerSize = Math.max(12, Math.round(height * 0.02));
    const titleSize = Math.max(18, Math.round(height * 0.032));
    const maxTextW = Math.round(width * 0.56);

    ctx.save();
    ctx.globalAlpha = safeAlpha;
    ctx.font = `600 ${titleSize}px Georgia, serif`;
    const lines = wrapCanvasText(ctx, safeTitle, maxTextW).slice(0, 2);
    const titleLineH = Math.round(titleSize * 1.2);
    let measuredW = 0;
    ctx.font = `700 ${kickerSize}px system-ui, -apple-system, sans-serif`;
    measuredW = Math.max(measuredW, ctx.measureText(label).width);
    ctx.font = `600 ${titleSize}px Georgia, serif`;
    lines.forEach((line) => {
      measuredW = Math.max(measuredW, ctx.measureText(line).width);
    });
    const boxW = Math.min(Math.round(width * 0.64), Math.round(measuredW + padX * 2));
    const boxH = Math.round(padY * 2 + kickerSize * 1.45 + lines.length * titleLineH);
    const boxY = boxBottom - boxH;
    const radius = Math.min(16, Math.round(boxH * 0.24));

    ctx.fillStyle = "rgba(26, 21, 17, 0.72)";
    ctx.beginPath();
    ctx.moveTo(boxX + radius, boxY);
    ctx.lineTo(boxX + boxW - radius, boxY);
    ctx.quadraticCurveTo(boxX + boxW, boxY, boxX + boxW, boxY + radius);
    ctx.lineTo(boxX + boxW, boxY + boxH - radius);
    ctx.quadraticCurveTo(boxX + boxW, boxY + boxH, boxX + boxW - radius, boxY + boxH);
    ctx.lineTo(boxX + radius, boxY + boxH);
    ctx.quadraticCurveTo(boxX, boxY + boxH, boxX, boxY + boxH - radius);
    ctx.lineTo(boxX, boxY + radius);
    ctx.quadraticCurveTo(boxX, boxY, boxX + radius, boxY);
    ctx.closePath();
    ctx.fill();

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(248, 225, 176, 0.92)";
    ctx.font = `700 ${kickerSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(label, boxX + padX, boxY + padY);

    ctx.fillStyle = "#fffaf0";
    ctx.font = `600 ${titleSize}px Georgia, serif`;
    lines.forEach((line, idx) => {
      ctx.fillText(line, boxX + padX, boxY + padY + Math.round(kickerSize * 1.45) + idx * titleLineH);
    });
    ctx.restore();
  }

  function drawTitleCard(ctx, width, height, story, alpha = 1, backdrop = null) {
    if (!ctx || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.fillStyle = "#181d26";
    ctx.fillRect(0, 0, width, height);
    if (backdrop) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha * 0.42));
      ctx.drawImage(backdrop, -width * 0.04, -height * 0.04, width * 1.08, height * 1.08);
      ctx.restore();
    }
    const vignette = ctx.createRadialGradient(width / 2, height / 2, width * 0.12, width / 2, height / 2, width * 0.7);
    vignette.addColorStop(0, "rgba(22, 27, 36, 0.35)");
    vignette.addColorStop(1, "rgba(12, 16, 22, 0.88)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(248, 225, 176, 0.9)";
    ctx.font = `600 ${Math.round(height * 0.032)}px Georgia, serif`;
    ctx.fillText("STORYBOX STUDIO PRESENTS", width / 2, height * 0.3);

    ctx.fillStyle = "#fffaf0";
    let fontSize = Math.round(height * 0.072);
    ctx.font = `700 ${fontSize}px Georgia, serif`;
    let lines = wrapCanvasText(ctx, story?.title || "Bedtime Story", width * 0.78);
    while (lines.length > 3 && fontSize > Math.round(height * 0.04)) {
      fontSize = Math.max(Math.round(height * 0.04), Math.round(fontSize * 0.86));
      ctx.font = `700 ${fontSize}px Georgia, serif`;
      lines = wrapCanvasText(ctx, story?.title || "Bedtime Story", width * 0.82);
    }
    const lineHeight = Math.round(fontSize * 1.24);
    const startY = height * 0.5 - ((lines.length - 1) * lineHeight) / 2;
    lines.forEach((line, idx) => {
      ctx.fillText(line, width / 2, startY + idx * lineHeight);
    });

    ctx.fillStyle = "rgba(255, 248, 232, 0.78)";
    ctx.font = `italic ${Math.round(height * 0.03)}px Georgia, serif`;
    ctx.fillText("An animated watercolor story film", width / 2, height * 0.76);
    ctx.restore();
  }

  function drawEndCreditsCard(ctx, width, height, story, alpha = 1, backdrop = null) {
    if (!ctx || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.fillStyle = "#151a22";
    ctx.fillRect(0, 0, width, height);
    if (backdrop) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha * 0.3));
      ctx.drawImage(backdrop, -width * 0.04, -height * 0.04, width * 1.08, height * 1.08);
      ctx.restore();
    }
    const vignette = ctx.createRadialGradient(width / 2, height / 2, width * 0.1, width / 2, height / 2, width * 0.68);
    vignette.addColorStop(0, "rgba(20, 24, 34, 0.4)");
    vignette.addColorStop(1, "rgba(10, 13, 19, 0.92)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const wonderPrompt = Array.isArray(story?.learning_guide?.wonder_questions)
      ? String(story.learning_guide.wonder_questions[0] || "").trim()
      : "";

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fffaf0";
    ctx.font = `italic 700 ${Math.round(height * 0.08)}px Georgia, serif`;
    ctx.fillText("The End", width / 2, height * (wonderPrompt ? 0.28 : 0.38));

    ctx.fillStyle = "rgba(248, 225, 176, 0.88)";
    const titleFont = Math.round(height * 0.032);
    ctx.font = `600 ${titleFont}px Georgia, serif`;
    const titleLines = wrapCanvasText(ctx, story?.title || "Storybox Studio", width * 0.78);
    const titleLineHeight = Math.round(titleFont * 1.28);
    const titleStartY = height * (wonderPrompt ? 0.43 : 0.54) - ((titleLines.length - 1) * titleLineHeight) / 2;
    titleLines.forEach((line, idx) => {
      ctx.fillText(line, width / 2, titleStartY + idx * titleLineHeight);
    });

    if (wonderPrompt) {
      const kickerFont = Math.round(height * 0.022);
      ctx.fillStyle = "rgba(248, 225, 176, 0.82)";
      ctx.font = `700 ${kickerFont}px system-ui, -apple-system, sans-serif`;
      ctx.fillText("TALK & WONDER TOGETHER", width / 2, height * 0.59);

      const promptFont = Math.round(height * 0.03);
      ctx.fillStyle = "#fffaf0";
      ctx.font = `italic 500 ${promptFont}px Georgia, serif`;
      const promptLines = wrapCanvasText(ctx, `“${wonderPrompt}”`, width * 0.76).slice(0, 3);
      const promptLineH = Math.round(promptFont * 1.32);
      promptLines.forEach((line, idx) => {
        ctx.fillText(line, width / 2, height * 0.65 + idx * promptLineH);
      });
    }

    ctx.fillStyle = "rgba(255, 248, 232, 0.68)";
    ctx.font = `400 ${Math.round(height * 0.024)}px Georgia, serif`;
    ctx.fillText("Created with love in Storybox Studio", width / 2, height * (wonderPrompt ? 0.86 : 0.72));
    ctx.restore();
  }

  function scheduleSoftNote(ctx, destination, freq, startTime, durationSec, peakGain = 0.08, type = "triangle") {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(2600, freq * 3.4), startTime);

    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    const attack = Math.min(0.06, durationSec * 0.15);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0005, peakGain), startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.04);
  }

  function scheduleScoreSpan(ctx, destination, profile, startOffset, durationSec, spreadStarts = []) {
    const beatSec = 60 / profile.tempoBpm;
    const barSec = beatSec * 4;
    const totalBars = Math.ceil(durationSec / barSec);

    for (let bar = 0; bar < totalBars; bar += 1) {
      const barStart = startOffset + bar * barSec;
      if (barStart >= startOffset + durationSec) break;
      const chord = profile.padChords[bar % profile.padChords.length];
      chord.forEach((hz) => {
        scheduleSoftNote(ctx, destination, hz, barStart, Math.min(barSec * 1.05, startOffset + durationSec - barStart), 0.032, "sine");
      });

      const pattern = [0, 2, 4, 2, 3, 5, 4, 1];
      for (let step = 0; step < 8; step += 1) {
        const noteTime = barStart + step * (beatSec / 2);
        if (noteTime >= startOffset + durationSec - 0.15) break;
        const noteIdx = (pattern[step] + (bar % 3)) % profile.scaleHz.length;
        const hz = profile.scaleHz[noteIdx];
        const vel = step % 4 === 0 ? 0.052 : 0.032;
        scheduleSoftNote(ctx, destination, hz, noteTime, beatSec * 1.4, vel, "triangle");
      }
    }

    if (Array.isArray(spreadStarts)) {
      spreadStarts.forEach((sec, idx) => {
        if (idx === 0 || !Number.isFinite(sec)) return;
        const t = startOffset + sec;
        if (t > startOffset && t < startOffset + durationSec - 0.5) {
          const chimeHz = profile.scaleHz[profile.scaleHz.length - 1] * 2;
          scheduleSoftNote(ctx, destination, chimeHz, t, 1.1, 0.028, "sine");
        }
      });
    }
  }

  async function renderOfflineCinemaScoreBuffer(durationSec, moodOrId, spreadStarts = []) {
    if (typeof OfflineAudioContext === "undefined" || !Number.isFinite(durationSec) || durationSec <= 0) {
      return null;
    }
    const profile = typeof moodOrId === "string" ? MOOD_PROFILES[moodOrId] || MOOD_PROFILES.meadow : moodOrId || MOOD_PROFILES.meadow;
    const sampleRate = 24000;
    const safeDuration = Math.min(900, Math.max(1, durationSec));
    const offline = new OfflineAudioContext(2, Math.ceil(safeDuration * sampleRate), sampleRate);
    const master = offline.createGain();
    master.gain.setValueAtTime(0.0001, 0);
    master.gain.linearRampToValueAtTime(0.75, Math.min(1.6, safeDuration * 0.15));
    master.gain.setValueAtTime(0.75, Math.max(1.6, safeDuration - 2.2));
    master.gain.linearRampToValueAtTime(0.0001, safeDuration);
    master.connect(offline.destination);

    scheduleScoreSpan(offline, master, profile, 0, safeDuration, spreadStarts);
    return offline.startRendering();
  }

  function createLiveCinemaScore(moodOrId) {
    const profile = typeof moodOrId === "string" ? MOOD_PROFILES[moodOrId] || MOOD_PROFILES.meadow : moodOrId || MOOD_PROFILES.meadow;
    let ctx = null;
    let master = null;
    let timer = null;
    let enabled = true;
    let playing = false;
    let barIndex = 0;
    let nextBarAt = 0;

    function ensureContext() {
      if (ctx || typeof AudioContext === "undefined") return ctx;
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = enabled ? 0.55 : 0.0001;
      master.connect(ctx.destination);
      return ctx;
    }

    function scheduleNextBar() {
      if (!playing || !ctx || !master) return;
      const beatSec = 60 / profile.tempoBpm;
      const barSec = beatSec * 4;
      const remainingSec = nextBarAt - ctx.currentTime;
      if (remainingSec > 0.12) {
        timer = window.setTimeout(scheduleNextBar, Math.max(60, Math.round((remainingSec - 0.08) * 1000)));
        return;
      }
      const now = Math.max(ctx.currentTime + 0.05, nextBarAt);
      const chord = profile.padChords[barIndex % profile.padChords.length];
      chord.forEach((hz) => scheduleSoftNote(ctx, master, hz, now, barSec * 1.05, 0.032, "sine"));

      const pattern = [0, 2, 4, 2, 3, 5, 4, 1];
      for (let step = 0; step < 8; step += 1) {
        const noteTime = now + step * (beatSec / 2);
        const noteIdx = (pattern[step] + (barIndex % 3)) % profile.scaleHz.length;
        const hz = profile.scaleHz[noteIdx];
        scheduleSoftNote(ctx, master, hz, noteTime, beatSec * 1.35, step % 4 === 0 ? 0.05 : 0.03, "triangle");
      }
      barIndex += 1;
      nextBarAt = now + barSec;
      timer = window.setTimeout(scheduleNextBar, Math.max(600, Math.round((nextBarAt - ctx.currentTime - 0.08) * 1000)));
    }

    return {
      mood: profile,
      start() {
        const c = ensureContext();
        if (!c) return;
        if (c.state === "suspended") c.resume().catch(() => {});
        if (playing) return;
        playing = true;
        scheduleNextBar();
      },
      pause() {
        playing = false;
        if (timer) {
          window.clearTimeout(timer);
          timer = null;
        }
        if (ctx && ctx.state === "running") {
          ctx.suspend().catch(() => {});
        }
      },
      setEnabled(next) {
        enabled = Boolean(next);
        if (master && ctx) {
          master.gain.setTargetAtTime(enabled ? 0.55 : 0.0001, ctx.currentTime, 0.12);
        }
      },
      isEnabled() {
        return enabled;
      },
      playTransitionChime() {
        if (!enabled || !playing || !ctx || !master || ctx.state !== "running") return;
        const chimeHz = profile.scaleHz[profile.scaleHz.length - 1] * 2;
        scheduleSoftNote(ctx, master, chimeHz, ctx.currentTime + 0.02, 1.0, 0.026, "sine");
      },
      stop() {
        playing = false;
        if (timer) {
          window.clearTimeout(timer);
          timer = null;
        }
        if (ctx) {
          ctx.close().catch(() => {});
          ctx = null;
          master = null;
        }
      },
    };
  }

  const api = {
    MOOD_PROFILES,
    inferStoryMood,
    createParticleField,
    drawAtmosphericParticles,
    drawLivingWatercolorFrame,
    drawWatercolorFilmGrade,
    drawChapterBanner,
    drawSceneTransition,
    drawTitleCard,
    drawEndCreditsCard,
    renderOfflineCinemaScoreBuffer,
    createLiveCinemaScore,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.StoryboxCinema = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
