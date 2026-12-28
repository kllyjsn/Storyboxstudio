(function initStoryboxStoryCircle(globalScope) {
  const STORY_CIRCLE_PLACES = [
    {
      id: "alpine-woods",
      title: "Alpine Forest Trail",
      caption: "Waldkindergarten pines, deer tracks, and snowmelt streams",
      symbol: "▲",
      tone: "alpine",
      inquiryTag: "Swiss Waldkindergarten",
      interestsPhrase: "a Swiss Waldkindergarten pine trail with mossy logs, animal tracks, and a clear snowmelt stream",
    },
    {
      id: "harbor-workshop",
      title: "Tidepool & Workshop",
      caption: "Massachusetts shore rocks, shells, and a cozy tinker bench",
      symbol: "◎",
      tone: "harbor",
      inquiryTag: "MA Inquiry",
      interestsPhrase: "a breezy Massachusetts tidepool shore and cozy wooden tinker workshop full of shells, lenses, and sketches",
    },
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
      id: "nature-explorer",
      title: "Nature explorer",
      caption: "Notice leaves, tracks, and tiny woodland wonders",
      badge: "♣",
      inquiryTag: "Swiss Waldkindergarten",
      interestsPhrase: "slowing down to observe mossy stones, animal tracks, and how rain helps the forest grow",
      lesson: "Noticing nature with patience and wonder",
      wonderSeed: "What tiny details in nature might you spot if you slow down and look closely?",
    },
    {
      id: "pattern-detective",
      title: "Pattern detective",
      caption: "Spot clues, count rhythms, and test a clever idea",
      badge: "◈",
      inquiryTag: "MA Inquiry",
      interestsPhrase: "spotting patterns in footprints and shells, asking why, and testing a gentle invention together",
      lesson: "Asking curious questions and testing ideas",
      wonderSeed: "What pattern or clue helps solve the puzzle?",
    },
    {
      id: "empathy-courage",
      title: "Empathy & courage",
      caption: "Notice a shy friend and build something kind together",
      badge: "♥",
      inquiryTag: "Pestalozzi · Head, Heart & Hand",
      interestsPhrase: "noticing a shy friend's feelings and using head, heart, and hands to craft a cozy shelter together",
      lesson: "Using head, heart, and hands to care for others",
      wonderSeed: "How can we tell what a quiet friend needs, and how can our hands help?",
    },
    {
      id: "world-words",
      title: "Gentle world words",
      caption: "Say Bonjour, Ciao, and Hallo to friendly neighbors",
      badge: "☼",
      inquiryTag: "Swiss Multilingual",
      interestsPhrase: "meeting friendly village neighbors who share warm greetings like Bonjour, Ciao, and Hallo along the path",
      lesson: "Curiosity and kindness welcome every voice",
      wonderSeed: "How many friendly ways can we say hello and thank you together?",
    },
    {
      id: "treasure",
      title: "Find a lost treasure",
      caption: "Follow clues together to something special",
      badge: "✦",
      inquiryTag: "Teamwork",
      interestsPhrase: "following gentle clues to find a lost little treasure and bring it safely home",
      lesson: "Working together helps everyone",
      wonderSeed: "Which clue would you follow first?",
    },
    {
      id: "bedtime",
      title: "Cozy bedtime quest",
      caption: "Say goodnight under the stars",
      badge: "☾",
      inquiryTag: "Bedtime Calm",
      interestsPhrase: "saying goodnight to favorite places and settling in under a starry bedtime sky",
      lesson: "Winding down feels safe and calm",
      wonderSeed: "What cozy sound or sight helps you feel ready for sleep?",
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
      heading: "What will we wonder and explore?",
      spokenPrompt: "Pick a Swiss or Massachusetts inquiry adventure, or a cozy bedtime quest.",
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
      inquiryTag: quest.inquiryTag || place.inquiryTag || "",
      wonderSeed: quest.wonderSeed || "",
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

  const RICH_WORD_GLOSSARY = {
    lantern: "A warm handheld light that helps travelers see softly in the dark.",
    meadow: "An open grassy field where wildflowers, bees, and breezes meet.",
    mossy: "Covered in soft, velvety green moss that loves cool shade and rain.",
    compass: "A small tool whose needle points north so explorers can find their way.",
    twilight: "The gentle blue-and-gold time right after sunset before night begins.",
    curious: "Eager to look closely, ask why, and discover how something works.",
    whisper: "A very soft, quiet voice — like wind moving through leaves.",
    courage: "Feeling a little nervous and still choosing a kind, steady step.",
    pattern: "Something that repeats in a noticeable order, like stripes, rhythms, or footprints.",
    shelter: "A cozy, safe place that keeps friends dry, warm, and protected.",
    breeze: "A light, friendly wind you can feel on your cheeks or see in the grass.",
    stream: "A small, clear ribbon of moving water winding past stones.",
    gentle: "Careful, soft, and kind with your hands, voice, or steps.",
    fireflies: "Tiny evening beetles that blink warm yellow-green lights as they fly.",
    journey: "A trip from one place to another where you notice new things along the way.",
    bridge: "A path built across water or stones so friends can cross safely.",
    garden: "A cared-for patch of earth where seeds, flowers, or vegetables grow.",
    wonder: "That warm, wide-eyed feeling when something makes you want to know more.",
    grateful: "Noticing something good and feeling thankful for it.",
    bonjour: "French for 'hello' or 'good day' — heard across western Switzerland.",
    ciao: "Italian for a warm 'hello' or 'see you soon' — heard in southern Switzerland.",
    hallo: "German for a friendly 'hello' — heard across northern and central Switzerland.",
    danke: "German for 'thank you' — a kind word to share when someone helps.",
    merci: "French for 'thank you' — used across Switzerland and around the world.",
    footprints: "Little tracks left behind in soil, sand, or snow that tell a story.",
    tidepool: "A rocky puddle left by the ocean where tiny sea creatures rest and hide.",
    pinecone: "The woody seed home of a pine tree that opens wide on dry, sunny days.",
    squirrel: "A nimble woodland climber with a bushy tail who gathers acorns and seeds.",
    telescope: "A special lens tube that brings faraway stars and moons closer to see.",
    inventor: "Someone who notices a problem, tries an idea, and builds something helpful.",
  };

  const COMMON_STOPWORDS = new Set([
    "about", "after", "again", "along", "always", "among", "around", "asked", "because",
    "before", "began", "being", "below", "beside", "between", "could", "every", "first",
    "found", "going", "great", "heard", "house", "into", "just", "known", "later",
    "little", "looked", "might", "never", "night", "other", "place", "quiet", "right",
    "round", "shall", "should", "since", "small", "smiled", "something", "started",
    "still", "story", "their", "there", "these", "thing", "think", "those", "through",
    "together", "under", "until", "voice", "walked", "water", "where", "which", "while",
    "whose", "would", "young", "chapter", "scene", "inside", "outside", "behind", "front",
  ]);

  function cleanText(value, maxLength = 260) {
    if (typeof value !== "string") return "";
    return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
  }

  function extractFallbackRichWords(spreadText, storyText) {
    const sources = [String(spreadText || ""), String(storyText || "")];
    const picked = [];
    const seen = new Set();

    for (const source of sources) {
      const tokens = source.match(/[A-Za-zÀ-ÿ'-]{5,}/g) || [];
      // First pass: prefer glossary words
      for (const raw of tokens) {
        const key = raw.toLowerCase().replace(/^['-]+|['-]+$/g, "");
        if (!key || seen.has(key) || COMMON_STOPWORDS.has(key)) continue;
        if (RICH_WORD_GLOSSARY[key]) {
          seen.add(key);
          picked.push({
            word: key.charAt(0).toUpperCase() + key.slice(1),
            meaning: RICH_WORD_GLOSSARY[key],
          });
          if (picked.length >= 3) return picked;
        }
      }
      // Second pass: vivid longer words from the spread/story
      for (const raw of tokens) {
        const key = raw.toLowerCase().replace(/^['-]+|['-]+$/g, "");
        if (!key || key.length < 6 || seen.has(key) || COMMON_STOPWORDS.has(key)) continue;
        seen.add(key);
        picked.push({
          word: key.charAt(0).toUpperCase() + key.slice(1),
          meaning: "Say it slowly together and spot how it fits this moment in the picture.",
        });
        if (picked.length >= 3) return picked;
      }
    }

    if (!picked.length) {
      return [
        { word: "Notice", meaning: "Look closely with calm eyes to spot small details." },
        { word: "Wonder", meaning: "Ask curious 'I wonder why…' questions together." },
        { word: "Gentle", meaning: "Kind, soft, and steady with words and hands." },
      ];
    }
    return picked;
  }

  function pickFallbackActivity(story) {
    const corpus = [
      story?.title,
      story?.summary,
      story?.parent_note,
      ...(Array.isArray(story?.chapters) ? story.chapters.map((c) => `${c?.title || ""} ${c?.text || ""}`) : []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    if (/bonjour|ciao|hallo|danke|merci|language|greet|village|market/.test(corpus)) {
      return {
        title: "2-Minute World-Word Greeting Walk",
        description: "Pick two friendly greetings from the story (like Bonjour, Ciao, or Hallo) and greet three stuffed animals or pillows around the room.",
        head: "Hear how different languages say the same warm welcome.",
        heart: "Practice smiling and making a new friend feel at home.",
        hand: "Wave or offer a gentle handshake as you say each greeting.",
      };
    }
    if (/pattern|clue|count|rhythm|invent|robot|tinker|shell|tidepool|bridge|puzzle/.test(corpus)) {
      return {
        title: "2-Minute Pattern Detective Hunt",
        description: "Find 3 everyday objects nearby (spoons, blocks, or socks) and build an A–B–A or size pattern together, then let your child change one piece for you to solve.",
        head: "Spot repeating patterns and test a prediction.",
        heart: "Take turns being the detective and the puzzle-maker.",
        hand: "Arrange real objects side by side — no screen needed.",
      };
    }
    if (/forest|meadow|creek|tree|leaf|leaves|moss|acorn|garden|rain|flower|bird|fox|squirrel|alpine/.test(corpus)) {
      return {
        title: "2-Minute Window or Porch Nature Notice",
        description: "Look out a window or step near the doorway together and name 1 color in the sky, 1 living thing (or shadow), and 1 gentle sound you can hear.",
        head: "Observe weather, light, and living things like a Waldkindergarten explorer.",
        heart: "Say a quiet thank-you for one thing nature shares today.",
        hand: "Trace the shape of a leaf or cloud in the air with one finger.",
      };
    }
    if (/sleep|bedtime|moon|star|lantern|goodnight|quilt|pillow|dream/.test(corpus)) {
      return {
        title: "2-Minute Lantern Breath & Cozy Gratitude",
        description: "Cup both hands like a tiny warm lantern, breathe in slowly as the lantern glows bright, and breathe out softly while naming one kind moment from today.",
        head: "Notice how slow breathing helps a busy mind settle.",
        heart: "Share one thing you felt proud of or thankful for today.",
        hand: "Hold your 'lantern' hands gently over your heart.",
      };
    }
    return {
      title: "2-Minute Head, Heart & Hand Story Replay",
      description: "Close the screen for two minutes and act out or sketch one favorite moment from this page using just your hands, a pillow, or a scrap of paper.",
      head: "Remember what happened first and why the characters chose it.",
      heart: "Talk about how the main character felt at the bravest part.",
      hand: "Build, draw, or act out one tiny scene together.",
    };
  }

  function buildFallbackSeeThinkWonder(spread, spreadIndex, totalSpreads) {
    const title = cleanText(spread?.chapterTitle || "", 80);
    const position =
      spreadIndex === 0
        ? "opening"
        : spreadIndex >= Math.max(0, totalSpreads - 1)
          ? "ending"
          : "middle";

    const seeOptions = [
      title
        ? `Look closely at "${title}." What colors, characters, or small details do you notice first?`
        : "Look closely at this page. What colors, characters, or small details do you notice first?",
      "Point to one tiny detail in the picture that someone reading too fast might miss.",
      "What clues in the picture show us where the characters are and what the weather or light feels like?",
    ];
    const thinkByPosition = {
      opening: "What do you think the characters might be feeling or hoping to discover right now?",
      middle: "Why do you think they chose this step — and what do you predict might happen on the next page?",
      ending: "What helped everyone most in this story, and how did the characters grow from the beginning?",
    };
    const wonderOptions = [
      "If you could step inside this picture for one minute, what would you ask or explore first?",
      "I wonder what sounds you would hear or what textures you could feel if you were standing right there?",
      "What is another clever or kind way the characters could try solving this moment?",
      "What part of this page makes you want to try something in real life tomorrow?",
    ];

    return {
      see: seeOptions[spreadIndex % seeOptions.length],
      think: thinkByPosition[position],
      wonder: wonderOptions[spreadIndex % wonderOptions.length],
    };
  }

  function normalizeRichWords(raw) {
    if (!Array.isArray(raw)) return [];
    const results = [];
    for (const item of raw) {
      if (typeof item === "string") {
        const word = cleanText(item, 48);
        if (!word) continue;
        const glossary = RICH_WORD_GLOSSARY[word.toLowerCase()];
        results.push({
          word,
          meaning: glossary || "Say it together and notice how it brings this scene to life.",
        });
      } else if (item && typeof item === "object") {
        const word = cleanText(item.word || item.term || item.label || "", 48);
        if (!word) continue;
        const meaning = cleanText(
          item.meaning || item.child_friendly_meaning || item.definition || item.explanation || item.hint || item.note || "",
          180
        );
        const language = cleanText(item.language || "", 32);
        const fullMeaning = meaning
          ? language
            ? `(${language}) ${meaning}`
            : meaning
          : RICH_WORD_GLOSSARY[word.toLowerCase()] || "Say it together and spot how it fits the story.";
        results.push({ word, meaning: fullMeaning });
      }
      if (results.length >= 4) break;
    }
    return results;
  }

  function normalizeActivity(raw) {
    if (!raw) return null;
    if (typeof raw === "string") {
      const description = cleanText(raw, 280);
      if (!description) return null;
      return {
        title: "2-Minute Screen-Free Activity",
        description,
        head: "",
        heart: "",
        hand: "",
      };
    }
    if (typeof raw === "object") {
      const title = cleanText(raw.title || raw.name || "2-Minute Head, Heart & Hand Activity", 90);
      const description = cleanText(
        raw.description || raw.instructions || raw.prompt || raw.summary || "",
        280
      );
      const head = cleanText(raw.head || "", 140);
      const heart = cleanText(raw.heart || "", 140);
      const hand = cleanText(raw.hand || "", 140);
      if (!description && !head && !heart && !hand) return null;
      return {
        title,
        description: description || "Try this quick 2-minute screen-free reflection together after the page.",
        head,
        heart,
        hand,
      };
    }
    return null;
  }

  function extractSeeThinkWonderFromGuide(lg, spread, spreadIndex, fallback) {
    const rawStw = lg.see_think_wonder || lg.seeThinkWonder;
    if (Array.isArray(rawStw) && rawStw.length) {
      const chapterIdx = Number.isInteger(spread?.chapterIndex) ? spread.chapterIndex : spreadIndex;
      const entry = rawStw[chapterIdx % rawStw.length] || rawStw[0];
      if (entry && typeof entry === "object") {
        const see = cleanText(entry.see, 220);
        const think = cleanText(entry.think, 220);
        const wonder = cleanText(entry.wonder, 220);
        if (see || think || wonder) {
          return {
            see: see || fallback.see,
            think: think || fallback.think,
            wonder: wonder || fallback.wonder,
          };
        }
      }
      if (typeof entry === "string") {
        const items = rawStw.map((v) => cleanText(v, 220)).filter(Boolean);
        if (items.length) {
          return {
            see: items[0] || fallback.see,
            think: items[1] || fallback.think,
            wonder: items[2] || fallback.wonder,
          };
        }
      }
    } else if (rawStw && typeof rawStw === "object") {
      const see = cleanText(rawStw.see, 220);
      const think = cleanText(rawStw.think, 220);
      const wonder = cleanText(rawStw.wonder, 220);
      if (see || think || wonder) {
        return {
          see: see || fallback.see,
          think: think || fallback.think,
          wonder: wonder || fallback.wonder,
        };
      }
    }

    const directSee = cleanText(lg.see, 220);
    const directThink = cleanText(lg.think, 220);
    const directWonder = cleanText(lg.wonder, 220);
    if (directSee || directThink || directWonder) {
      return {
        see: directSee || fallback.see,
        think: directThink || fallback.think,
        wonder: directWonder || fallback.wonder,
      };
    }

    const prompts = lg.conversation_prompts || lg.dialogic_prompts || lg.prompts || lg.wonder_questions;
    if (Array.isArray(prompts) && prompts.length) {
      const strings = prompts
        .map((item) => {
          if (typeof item === "string") return cleanText(item, 220);
          if (item && typeof item === "object") {
            return cleanText(item.prompt || item.question || item.text || "", 220);
          }
          return "";
        })
        .filter(Boolean);
      if (strings.length) {
        return {
          see: strings[0] || fallback.see,
          think: strings[1] || fallback.think,
          wonder: strings[2] || fallback.wonder,
        };
      }
    }

    return null;
  }

  function buildPauseAndWonderGuide({
    story = null,
    spread = null,
    spreadIndex = 0,
    totalSpreads = 1,
  } = {}) {
    const safeIndex = Math.max(0, Number(spreadIndex) || 0);
    const safeTotal = Math.max(1, Number(totalSpreads) || 1);
    const fallbackStw = buildFallbackSeeThinkWonder(spread, safeIndex, safeTotal);
    const storyText = Array.isArray(story?.chapters)
      ? story.chapters.map((c) => `${c?.title || ""} ${c?.text || ""}`).join(" ")
      : "";
    const fallbackWords = extractFallbackRichWords(spread?.text || "", storyText);
    const fallbackActivity = pickFallbackActivity(story);

    const lg = story && typeof story === "object" ? story.learning_guide || story.learningGuide : null;
    if (!lg || typeof lg !== "object") {
      return {
        source: "fallback",
        focusLabel: "Swiss–MA Dialogic Reading",
        seeThinkWonder: fallbackStw,
        richWords: fallbackWords,
        activity: fallbackActivity,
      };
    }

    const guideStw = extractSeeThinkWonderFromGuide(lg, spread, safeIndex, fallbackStw);
    const guideWords = normalizeRichWords(
      lg.rich_words || lg.richWords || lg.vocabulary || lg.story_words || lg.wonder_words || lg.world_words
    );
    const guideActivity = normalizeActivity(
      lg.head_heart_hand ||
        lg.headHeartHand ||
        lg.screen_free_activity ||
        lg.screenFreeActivity ||
        lg.offline_activity ||
        lg.activity
    );
    const hasGuideContent = Boolean(guideStw || guideWords.length || guideActivity);
    const focusLabel = cleanText(
      lg.pedagogy_focus || lg.inquiry_focus || lg.focus || lg.theme || "Swiss–MA Dialogic Reading",
      72
    );

    return {
      source: hasGuideContent ? "learning_guide" : "fallback",
      focusLabel,
      seeThinkWonder: guideStw || fallbackStw,
      richWords: guideWords.length ? guideWords : fallbackWords,
      activity: guideActivity || fallbackActivity,
    };
  }

  const exported = {
    STORY_CIRCLE_PLACES,
    STORY_CIRCLE_QUESTS,
    STORY_CIRCLE_MOODS,
    STORY_CIRCLE_STEPS,
    buildStoryCircleDraft,
    buildPauseAndWonderGuide,
  };

  globalScope.StoryboxStoryCircle = exported;
  globalScope.StoryboxPauseWonder = { buildPauseAndWonderGuide };
})(globalThis);
