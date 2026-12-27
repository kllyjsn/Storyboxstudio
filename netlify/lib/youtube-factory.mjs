import seriesBible from "../../factory/series/pippa-and-bramble.json" with { type: "json" };

export const YOUTUBE_FACTORY_ADMIN_EMAIL = "kllyjsn@gmail.com";

export function isYouTubeFactoryAdmin(user) {
  const email = String(user?.email || "").trim().toLowerCase();
  return email === YOUTUBE_FACTORY_ADMIN_EMAIL;
}

export function getFactorySeriesCatalog() {
  const beats = Number(seriesBible.target_beats || 28);
  const bridges = Number(seriesBible.target_bridges || 10);
  const images = beats + 1;
  const estTotalUsd = Number((0.03 + images * 0.035 + bridges * 0.1 + beats * 0.015).toFixed(2));
  return {
    adminEmail: YOUTUBE_FACTORY_ADMIN_EMAIL,
    seriesId: seriesBible.series_id,
    seriesTitle: seriesBible.series_title,
    tagline: seriesBible.tagline,
    websiteCta: seriesBible.website_cta,
    madeForKids: Boolean(seriesBible.made_for_kids),
    targetMinutes: Number(seriesBible.target_minutes || 10),
    targetBeats: beats,
    targetBridges: bridges,
    estimatedCostPerEpisodeUsd: estTotalUsd,
    visualBible: seriesBible.visual_bible,
    voices: seriesBible.voices,
    episodes: (seriesBible.episodes || []).map((ep) => ({
      ...ep,
      cliCommand: `python3 scripts/build_youtube_episode.py --episode ${ep.id} --admin-email ${YOUTUBE_FACTORY_ADMIN_EMAIL}`,
    })),
  };
}

export function buildStudioPresetForEpisode(episodeId) {
  const ep = (seriesBible.episodes || []).find((item) => item.id === episodeId);
  if (!ep) return null;
  const moodMap = {
    adventure: "gentle adventure",
    meadow: "gentle adventure",
    winter: "cozy and sleepy",
    lullaby: "cozy and sleepy",
  };
  return {
    episodeId: ep.id,
    episodeNumber: ep.episode_number,
    title: ep.title,
    nickname: "Pippa",
    age: "6",
    interests: `${ep.premise} Acts: ${(ep.acts || []).join(" -> ")}`.slice(0, 240),
    characters: "Pippa (6-year-old in ochre beanie & sage cardigan) and Bramble (scruffy brown terrier in red neckerchief)",
    lesson: "Kindness, quiet curiosity, and helping woodland neighbors before bedtime",
    mood: moodMap[ep.mood] || "gentle adventure",
    minutes: Number(seriesBible.target_minutes || 10),
    visualBible: seriesBible.visual_bible.slice(0, 600),
    cliCommand: `python3 scripts/build_youtube_episode.py --episode ${ep.id} --admin-email ${YOUTUBE_FACTORY_ADMIN_EMAIL}`,
  };
}
