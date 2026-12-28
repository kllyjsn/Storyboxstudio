import {
  getEditorialInboxThumbnail,
  listEditorialInboxItems,
} from "./editorial-inbox.mjs";
import {
  LEARN_AGE_BANDS,
  LEARN_MATH_PATHS,
  LEARN_STANDARDS_FRAMEWORKS,
  LEARN_TOPICS,
  QUALITY_CRITERIA,
  STANDARDS_DISCLAIMER,
  sanitizeLearnFields,
  sanitizeLearnParentGuide,
  sanitizeOfflineCompanion,
  sanitizeQualityReview,
  sanitizeSourceNotes,
  sanitizeStandardsAlignments,
  validateLearnPublication,
} from "./learn-schema.mjs";

export {
  LEARN_AGE_BANDS,
  LEARN_MATH_PATHS,
  LEARN_STANDARDS_FRAMEWORKS,
  LEARN_TOPICS,
  QUALITY_CRITERIA,
  STANDARDS_DISCLAIMER,
  sanitizeLearnFields,
  sanitizeLearnParentGuide,
  sanitizeOfflineCompanion,
  sanitizeQualityReview,
  sanitizeSourceNotes,
  sanitizeStandardsAlignments,
  validateLearnPublication,
};

const MAX_PUBLIC_ITEMS = 120;

export function toPublicLearnItem(item) {
  if (!item || item.status !== "published") return null;
  const qualityReview = sanitizeQualityReview(item.qualityReview);
  try {
    validateLearnPublication(item, qualityReview);
  } catch {
    return null;
  }
  return {
    id: item.id,
    title: item.title,
    seriesTitle: item.seriesTitle,
    hook: item.hook,
    synopsis: item.synopsis,
    contentType: item.contentType,
    topic: item.topic,
    topicLabel: LEARN_TOPICS[item.topic].label,
    ageBand: item.ageBand,
    ageLabel: LEARN_AGE_BANDS[item.ageBand],
    learningGoal: item.learningGoal,
    runtimeLabel: item.runtimeLabel,
    videoUrl: item.videoUrl,
    deliverableUrl: item.deliverableUrl,
    captionsUrl: item.captionsUrl,
    transcript: item.transcript,
    parentGuide: item.parentGuide,
    offlineCompanion: item.offlineCompanion,
    standardsAlignments: item.standardsAlignments,
    sourceNotes: item.sourceNotes,
    thumbnailUrl: item.thumbnailUrl
      ? `/api/learn?thumbnail=${encodeURIComponent(item.id)}`
      : "",
    qualityReview: {
      passed: true,
      total: qualityReview.total,
      criteria: Object.values(QUALITY_CRITERIA),
    },
    publishedAt: item.reviewedAt || item.updatedAt || item.createdAt,
  };
}

export async function getPublicLearnCatalog({ store, gitInboxDir, gitItems } = {}) {
  const { items } = await listEditorialInboxItems({
    status: "published",
    store,
    gitInboxDir,
    gitItems,
  });
  const publicItems = items
    .map(toPublicLearnItem)
    .filter(Boolean)
    .slice(0, MAX_PUBLIC_ITEMS);
  return {
    items: publicItems,
    topics: LEARN_TOPICS,
    ageBands: LEARN_AGE_BANDS,
    mathPaths: LEARN_MATH_PATHS,
    qualityCriteria: Object.values(QUALITY_CRITERIA),
    standardsDisclaimer: STANDARDS_DISCLAIMER,
  };
}

export async function getPublicLearnThumbnail(id, { store, gitInboxDir, gitItems } = {}) {
  const { items } = await listEditorialInboxItems({
    status: "published",
    store,
    gitInboxDir,
    gitItems,
  });
  const matched = items.find((item) => item.id === id && toPublicLearnItem(item));
  if (!matched?.revisionId) return null;
  return getEditorialInboxThumbnail(id, {
    revisionId: matched.revisionId,
    store,
    gitInboxDir,
    gitItems,
  });
}
