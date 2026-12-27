(function initStoryboxStoryCircle(globalScope) {
  const STORY_CIRCLE_PLACES = [
    {
      id: "meadow",
      title: "Sunlit Meadow",
      caption: "Dandelion seeds and sunny hills",
      symbol: "✿",
      tone: "meadow",
      interestsPhrase: "a sunlit meadow with dancing dandelion seeds and breezy grassy hills",
    },
    {
      id: "forest",
      title: "Rainy Forest Creek",
      caption: "Mossy stones and a red paper boat",
      symbol: "≈",
      tone: "forest",
      interestsPhrase: "a mossy rainy forest creek with stepping stones and a floating red paper boat",
    },
    {
      id: "treehouse",
      title: "Oak Treehouse",
      caption: "A secret wooden lookout in the leaves",
      symbol: "⌂",
      tone: "treehouse",
      interestsPhrase: "a cozy wooden treehouse tucked high inside a friendly old oak tree",
    },
    {
      id: "pond",
      title: "Firefly Lantern Pond",
      caption: "Glowing lanterns and a quiet rowboat",
      symbol: "✦",
      tone: "pond",
      interestsPhrase: "a quiet twilight pond with glowing fireflies, a warm lantern, and a wooden rowboat",
    },
  ];

  const STORY_CIRCLE_QUESTS = [
    {
      id: "treasure",
      title: "Find a lost treasure",
      caption: "Follow clues together to something special",
      badge: "✦",
      interestsPhrase: "following gentle clues to find a lost little treasure and bring it safely home",
      lesson: "Working together helps everyone",
    },
    {
      id: "friend",
      title: "Help a new friend",
      caption: "Notice someone shy and lend a hand",
      badge: "♥",
      interestsPhrase: "meeting a shy woodland creature who needs a kind helping hand",
      lesson: "Kindness helps new friendships grow",
    },
    {
      id: "silly",
      title: "A silly surprise",
      caption: "A funny mix-up that ends in giggles",
      badge: "☀",
      interestsPhrase: "a playful, silly mix-up that turns into a joyful surprise full of giggles",
      lesson: "Laughing together after a mistake",
    },
    {
      id: "bedtime",
      title: "Cozy bedtime quest",
      caption: "Say goodnight under the stars",
      badge: "☾",
      interestsPhrase: "saying goodnight to favorite places and settling in under a starry bedtime sky",
      lesson: "Winding down feels safe and calm",
    },
  ];

  const STORY_CIRCLE_MOODS = [
    {
      value: "cozy and sleepy",
      title: "Cozy & sleepy",
      caption: "Soft, calm, and ready for bedtime",
      badge: "☾",
    },
    {
      value: "gentle adventure",
      title: "Gentle adventure",
      caption: "Curious, warm, and brave",
      badge: "✦",
    },
    {
      value: "silly and playful",
      title: "Silly & playful",
      caption: "Giggles, surprises, and fun",
      badge: "☀",
    },
  ];

  const STORY_CIRCLE_STEPS = [
    {
      id: "characters",
      heading: "Who comes along?",
      spokenPrompt: "Who should be in tonight's story? Tap one or two friends.",
    },
    {
      id: "place",
      heading: "Where do we go?",
      spokenPrompt: "Where does our adventure happen? Pick a picture.",
    },
    {
      id: "quest",
      heading: "What happens next?",
      spokenPrompt: "What kind of adventure should it be?",
    },
    {
      id: "mood",
      heading: "How should it feel?",
      spokenPrompt: "How should tonight's story feel?",
    },
  ];

  function buildStoryCircleDraft({
    selectedCharacters = [],
    placeId = "",
    questId = "",
    moodValue = "",
    maxCharacters = 4,
  } = {}) {
    const place = STORY_CIRCLE_PLACES.find((item) => item.id === placeId) || STORY_CIRCLE_PLACES[0];
    const quest = STORY_CIRCLE_QUESTS.find((item) => item.id === questId) || STORY_CIRCLE_QUESTS[0];
    const mood = STORY_CIRCLE_MOODS.find((item) => item.value === moodValue) || STORY_CIRCLE_MOODS[1];
    const safeCharacters = Array.isArray(selectedCharacters)
      ? selectedCharacters.filter((c) => c && typeof c.id === "string" && typeof c.name === "string").slice(0, maxCharacters)
      : [];
    const characterIds = safeCharacters.map((c) => c.id);
    const characterNames = safeCharacters
      .map((c) => {
        const name = c.name.trim();
        return name ? `${name} (${c.isStarter ? "Storybox" : "Custom"})` : "";
      })
      .filter(Boolean);
    const rawInterests = `Exploring ${place.interestsPhrase}, ${quest.interestsPhrase}.`;
    const interests = rawInterests.slice(0, 240);
    const lesson = String(quest.lesson || "").slice(0, 180);

    return {
      characterIds,
      characterNames,
      place,
      quest,
      mood: mood.value,
      moodLabel: mood.title,
      interests,
      lesson,
      summaryLines: [
        { label: "Friends", value: characterNames.length ? characterNames.join(", ") : "None chosen (invent new friends)" },
        { label: "Place", value: place.title },
        { label: "Adventure", value: quest.title },
        { label: "Feeling", value: mood.title },
      ],
    };
  }

  globalScope.StoryboxStoryCircle = {
    STORY_CIRCLE_PLACES,
    STORY_CIRCLE_QUESTS,
    STORY_CIRCLE_MOODS,
    STORY_CIRCLE_STEPS,
    buildStoryCircleDraft,
  };
})(globalThis);
