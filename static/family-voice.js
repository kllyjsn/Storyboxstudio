(function initStoryboxFamilyVoice(globalScope) {
  const FAMILY_VOICE_DB_NAME = "storybox-family-voice";
  const FAMILY_VOICE_STORE_NAME = "recordings";
  const VOICE_PREFERENCE_STORAGE_KEY = "storybox-voice-preference-v1";
  const MAX_RECORDING_SECONDS = 30 * 60;
  const MAX_READER_LABEL_LENGTH = 40;
  const VOICE_SOURCES = Object.freeze({
    AI: "ai",
    FAMILY: "family",
  });
  const PREFERRED_MIME_TYPES = Object.freeze([
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ]);

  function isRecordingSupported(env = globalScope) {
    return Boolean(
      env &&
        typeof env.MediaRecorder === "function" &&
        env.navigator &&
        env.navigator.mediaDevices &&
        typeof env.navigator.mediaDevices.getUserMedia === "function"
    );
  }

  function selectSupportedMimeType(MediaRecorderCtor = globalScope.MediaRecorder) {
    if (!MediaRecorderCtor || typeof MediaRecorderCtor.isTypeSupported !== "function") {
      return "";
    }
    for (const mimeType of PREFERRED_MIME_TYPES) {
      try {
        if (MediaRecorderCtor.isTypeSupported(mimeType)) return mimeType;
      } catch {
        // Ignore browser quirks and continue checking fallbacks.
      }
    }
    return "";
  }

  function fileExtensionForMimeType(mimeType) {
    const normalized = String(mimeType || "").toLowerCase();
    if (normalized.includes("mp4") || normalized.includes("m4a") || normalized.includes("aac")) return "m4a";
    if (normalized.includes("ogg")) return "ogg";
    if (normalized.includes("wav")) return "wav";
    return "webm";
  }

  function formatRecordingTimer(seconds) {
    const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  function sanitizeReaderLabel(label) {
    return String(label || "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_READER_LABEL_LENGTH);
  }

  function describeMicrophoneError(error) {
    const name = String(error?.name || "");
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Microphone access was blocked. Allow microphone permission for this site in your browser settings, then try again.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No microphone was found on this device. Connect a microphone and try again.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "Your microphone is busy in another app or tab. Close the other app and try again.";
    }
    if (name === "SecurityError") {
      return "Microphone recording requires a secure (HTTPS or localhost) connection.";
    }
    if (name === "OverconstrainedError") {
      return "This device's microphone could not start with the requested audio settings.";
    }
    return "Could not start microphone recording. Check your browser's microphone permission and try again.";
  }

  function resolveVoiceSource({ preferred = "", hasAiAudio = false, hasFamilyAudio = false } = {}) {
    const showToggle = Boolean(hasFamilyAudio);
    if (!hasAiAudio && !hasFamilyAudio) {
      return {
        active: null,
        showToggle: false,
        canUseAi: false,
        canUseFamily: false,
      };
    }
    let active;
    if (preferred === VOICE_SOURCES.FAMILY && hasFamilyAudio) {
      active = VOICE_SOURCES.FAMILY;
    } else if (preferred === VOICE_SOURCES.AI && hasAiAudio) {
      active = VOICE_SOURCES.AI;
    } else if (hasFamilyAudio && !hasAiAudio) {
      active = VOICE_SOURCES.FAMILY;
    } else if (hasAiAudio && !hasFamilyAudio) {
      active = VOICE_SOURCES.AI;
    } else {
      active = VOICE_SOURCES.AI;
    }
    return {
      active,
      showToggle,
      canUseAi: Boolean(hasAiAudio),
      canUseFamily: Boolean(hasFamilyAudio),
    };
  }

  function createFamilyVoiceRecord({
    storyId,
    blob,
    durationSeconds = 0,
    mimeType = "",
    readerLabel = "",
    recordedAt = Date.now(),
  } = {}) {
    const cleanStoryId = String(storyId || "").trim();
    if (!cleanStoryId) throw new Error("Story id is required.");
    if (!blob || typeof blob.size !== "number" || blob.size <= 0) {
      throw new Error("Recording audio blob is empty.");
    }
    const cleanDuration = Number.isFinite(durationSeconds) && durationSeconds >= 0
      ? Math.min(MAX_RECORDING_SECONDS, Math.round(durationSeconds * 10) / 10)
      : 0;
    const cleanMime = String(mimeType || blob.type || "audio/webm").slice(0, 80);
    return {
      storyId: cleanStoryId,
      blob,
      durationSeconds: cleanDuration,
      mimeType: cleanMime,
      readerLabel: sanitizeReaderLabel(readerLabel),
      recordedAt: Number.isFinite(recordedAt) ? recordedAt : Date.now(),
    };
  }

  function readVoicePreferences(storage = globalScope.localStorage) {
    if (!storage || typeof storage.getItem !== "function") return {};
    try {
      const parsed = JSON.parse(storage.getItem(VOICE_PREFERENCE_STORAGE_KEY) || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const cleaned = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (value === VOICE_SOURCES.AI || value === VOICE_SOURCES.FAMILY) {
          cleaned[key] = value;
        }
      }
      return cleaned;
    } catch {
      return {};
    }
  }

  function getStoryVoicePreference(storyId, storage = globalScope.localStorage) {
    if (!storyId) return "";
    const prefs = readVoicePreferences(storage);
    return prefs[storyId] || "";
  }

  function setStoryVoicePreference(storyId, source, storage = globalScope.localStorage) {
    if (!storyId || !storage || typeof storage.setItem !== "function") return;
    const prefs = readVoicePreferences(storage);
    if (source === VOICE_SOURCES.AI || source === VOICE_SOURCES.FAMILY) {
      prefs[storyId] = source;
    } else {
      delete prefs[storyId];
    }
    try {
      storage.setItem(VOICE_PREFERENCE_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore quota errors on preference storage.
    }
  }

  function openFamilyVoiceDb(idb = globalScope.indexedDB) {
    if (!idb || typeof idb.open !== "function") {
      return Promise.reject(new Error("IndexedDB is not available in this browser."));
    }
    return new Promise((resolve, reject) => {
      const request = idb.open(FAMILY_VOICE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(FAMILY_VOICE_STORE_NAME)) {
          request.result.createObjectStore(FAMILY_VOICE_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function useFamilyVoiceStore(mode, operation, idb = globalScope.indexedDB) {
    const db = await openFamilyVoiceDb(idb);
    return new Promise((resolve, reject) => {
      let settled = false;
      let result;
      const finishError = (err) => {
        if (settled) return;
        settled = true;
        try { db.close(); } catch {}
        reject(err);
      };
      const transaction = db.transaction(FAMILY_VOICE_STORE_NAME, mode);
      const request = operation(transaction.objectStore(FAMILY_VOICE_STORE_NAME));
      request.onsuccess = () => {
        result = request.result;
      };
      request.onerror = () => finishError(request.error);
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        db.close();
        resolve(result);
      };
      transaction.onabort = () => finishError(transaction.error || new Error("Storage transaction aborted."));
      transaction.onerror = () => finishError(transaction.error || new Error("Storage transaction failed."));
    });
  }

  async function saveFamilyVoice(storyId, recordInput, idb = globalScope.indexedDB) {
    const record = createFamilyVoiceRecord({ ...recordInput, storyId });
    await useFamilyVoiceStore("readwrite", (store) => store.put(record, record.storyId), idb);
    return record;
  }

  async function getFamilyVoice(storyId, idb = globalScope.indexedDB) {
    if (!storyId) return null;
    const record = await useFamilyVoiceStore("readonly", (store) => store.get(storyId), idb);
    if (!record || !record.blob) return null;
    return record;
  }

  async function deleteFamilyVoice(storyId, idb = globalScope.indexedDB) {
    if (!storyId) return;
    await useFamilyVoiceStore("readwrite", (store) => store.delete(storyId), idb);
  }

  async function listFamilyVoiceStoryIds(idb = globalScope.indexedDB) {
    const keys = await useFamilyVoiceStore("readonly", (store) => store.getAllKeys(), idb);
    return new Set(Array.isArray(keys) ? keys.map(String) : []);
  }

  function createRecorderController({
    mediaDevices = globalScope.navigator?.mediaDevices,
    MediaRecorderCtor = globalScope.MediaRecorder,
    now = () => Date.now(),
    setIntervalFn = (...args) => globalScope.setInterval(...args),
    clearIntervalFn = (id) => globalScope.clearInterval(id),
    maxSeconds = MAX_RECORDING_SECONDS,
    onStateChange = () => {},
    onTick = () => {},
    onComplete = () => {},
    onError = () => {},
  } = {}) {
    let status = "idle";
    let stream = null;
    let recorder = null;
    let chunks = [];
    let activeMimeType = "";
    let accumulatedMs = 0;
    let segmentStartedAt = 0;
    let timerId = null;
    let cancelling = false;
    let activeRequestId = 0;

    function computeElapsedSeconds() {
      const runningMs = status === "recording" && segmentStartedAt > 0 ? Math.max(0, now() - segmentStartedAt) : 0;
      return (accumulatedMs + runningMs) / 1000;
    }

    function stopTimer() {
      if (timerId !== null) {
        clearIntervalFn(timerId);
        timerId = null;
      }
    }

    function releaseStream() {
      if (!stream) return;
      try {
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        // Ignore cleanup errors.
      }
      stream = null;
    }

    function emitState() {
      onStateChange(getState());
    }

    function getState() {
      return {
        status,
        elapsedSeconds: computeElapsedSeconds(),
        canPause: Boolean(recorder && typeof recorder.pause === "function" && typeof recorder.resume === "function"),
      };
    }

    function startTimer() {
      stopTimer();
      timerId = setIntervalFn(() => {
        const elapsed = computeElapsedSeconds();
        onTick(elapsed);
        if (elapsed >= maxSeconds && (status === "recording" || status === "paused")) {
          stop();
        }
      }, 250);
    }

    async function start() {
      if (status === "requesting" || status === "recording" || status === "paused") return;
      if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function" || typeof MediaRecorderCtor !== "function") {
        const err = new Error("Voice recording is not supported in this browser.");
        onError(err, err.message);
        return;
      }
      cancelling = false;
      const requestId = ++activeRequestId;
      chunks = [];
      accumulatedMs = 0;
      segmentStartedAt = 0;
      status = "requesting";
      emitState();
      let acquiredStream = null;
      try {
        acquiredStream = await mediaDevices.getUserMedia({ audio: true });
      } catch (error) {
        if (requestId !== activeRequestId) return;
        status = "idle";
        emitState();
        onError(error, describeMicrophoneError(error));
        return;
      }

      if (cancelling || requestId !== activeRequestId) {
        try {
          acquiredStream.getTracks().forEach((track) => track.stop());
        } catch {}
        if (requestId === activeRequestId) {
          status = "idle";
          emitState();
        }
        return;
      }
      stream = acquiredStream;

      activeMimeType = selectSupportedMimeType(MediaRecorderCtor);
      try {
        recorder = activeMimeType
          ? new MediaRecorderCtor(stream, { mimeType: activeMimeType })
          : new MediaRecorderCtor(stream);
      } catch {
        try {
          activeMimeType = "";
          recorder = new MediaRecorderCtor(stream);
        } catch (error) {
          releaseStream();
          status = "idle";
          emitState();
          onError(error, describeMicrophoneError(error));
          return;
        }
      }

      recorder.ondataavailable = (event) => {
        if (event?.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onerror = (event) => {
        const error = event?.error || new Error("Recording interrupted.");
        stopTimer();
        releaseStream();
        recorder = null;
        status = "idle";
        emitState();
        onError(error, describeMicrophoneError(error));
      };

      recorder.onstop = () => {
        if (status === "recording" && segmentStartedAt > 0) {
          accumulatedMs += Math.max(0, now() - segmentStartedAt);
          segmentStartedAt = 0;
        }
        const durationSeconds = accumulatedMs / 1000;
        const mimeType = recorder?.mimeType || activeMimeType || chunks[0]?.type || "audio/webm";
        const recordedChunks = chunks.slice();
        const wasCancelled = cancelling;
        stopTimer();
        releaseStream();
        recorder = null;
        chunks = [];
        status = "idle";
        cancelling = false;
        emitState();
        if (wasCancelled) return;
        const blob = new Blob(recordedChunks, { type: mimeType });
        if (blob.size <= 0) {
          const emptyErr = new Error("No audio was captured. Try speaking closer to the microphone.");
          onError(emptyErr, emptyErr.message);
          return;
        }
        onComplete({
          blob,
          durationSeconds,
          mimeType: blob.type || mimeType,
        });
      };

      try {
        recorder.start(250);
      } catch {
        recorder.start();
      }
      segmentStartedAt = now();
      status = "recording";
      startTimer();
      onTick(0);
      emitState();
    }

    function pause() {
      if (status !== "recording" || !recorder || typeof recorder.pause !== "function") return false;
      try {
        recorder.pause();
        if (segmentStartedAt > 0) {
          accumulatedMs += Math.max(0, now() - segmentStartedAt);
          segmentStartedAt = 0;
        }
        status = "paused";
        stopTimer();
        onTick(computeElapsedSeconds());
        emitState();
        return true;
      } catch {
        return false;
      }
    }

    function resume() {
      if (status !== "paused" || !recorder || typeof recorder.resume !== "function") return false;
      try {
        recorder.resume();
        segmentStartedAt = now();
        status = "recording";
        startTimer();
        emitState();
        return true;
      } catch {
        return false;
      }
    }

    function stop() {
      if (!recorder || (status !== "recording" && status !== "paused")) return false;
      if (status === "recording" && segmentStartedAt > 0) {
        accumulatedMs += Math.max(0, now() - segmentStartedAt);
        segmentStartedAt = 0;
      }
      stopTimer();
      try {
        recorder.stop();
        return true;
      } catch {
        releaseStream();
        recorder = null;
        status = "idle";
        emitState();
        return false;
      }
    }

    function cancel() {
      cancelling = true;
      activeRequestId += 1;
      stopTimer();
      if (recorder && (status === "recording" || status === "paused")) {
        try {
          recorder.stop();
        } catch {
          releaseStream();
          recorder = null;
          status = "idle";
          cancelling = false;
          emitState();
        }
        return;
      }
      releaseStream();
      recorder = null;
      chunks = [];
      accumulatedMs = 0;
      segmentStartedAt = 0;
      status = "idle";
      emitState();
    }

    return {
      start,
      pause,
      resume,
      stop,
      cancel,
      getState,
    };
  }

  globalScope.StoryboxFamilyVoice = {
    FAMILY_VOICE_DB_NAME,
    FAMILY_VOICE_STORE_NAME,
    VOICE_PREFERENCE_STORAGE_KEY,
    MAX_RECORDING_SECONDS,
    MAX_READER_LABEL_LENGTH,
    VOICE_SOURCES,
    PREFERRED_MIME_TYPES,
    isRecordingSupported,
    selectSupportedMimeType,
    fileExtensionForMimeType,
    formatRecordingTimer,
    sanitizeReaderLabel,
    describeMicrophoneError,
    resolveVoiceSource,
    createFamilyVoiceRecord,
    getStoryVoicePreference,
    setStoryVoicePreference,
    saveFamilyVoice,
    getFamilyVoice,
    deleteFamilyVoice,
    listFamilyVoiceStoryIds,
    createRecorderController,
  };
})(globalThis);
