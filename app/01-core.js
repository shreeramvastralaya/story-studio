(function () {
  const STORAGE_KEY = "story_studio_settings_v1";

  const STYLE_PRESETS = {
    suspense_vector: {
      label: "Suspense Flat Vector",
      short: "Suspense Vector",
      bgPrompt:
        "sharp flat 2D vector motion graphics editorial illustration, crisp geometric silhouettes, high contrast dark navy and glowing cyan-white atmospheric gradients, subtle grain texture, cinematic depth layers, no text, no watermark, no people",
      charPrompt:
        "sharp flat 2D vector character illustration, bold clean silhouette, high contrast vivid accent colors, smooth minimal geometric shading, crisp edges, no text, no watermark",
    },
    mythic_2d: {
      label: "Mythological 2D Painting (अमर चित्र कथा जैसा)",
      short: "Mythic 2D Art",
      bgPrompt:
        "epic Indian mythological 2D digital painting, rich golden hour warm amber and deep teal palette, grand painterly brush texture, layered atmospheric perspective, cinematic volumetric lighting, no text, no watermark, no characters",
      charPrompt:
        "epic Indian mythological 2D digital painting, detailed royal traditional attire, expressive clean face, soft golden rim light, crisp painterly edges, no text, no watermark",
    },
    cute_3d: {
      label: "Bright 3D Cartoon (जानवर / बच्चों की कहानियाँ)",
      short: "3D Cartoon",
      bgPrompt:
        "vibrant stylized 3D animated movie background environment, soft global illumination, lush clean shapes, cheerful atmospheric depth, high polish, no text, no watermark, no characters",
      charPrompt:
        "charming stylized 3D animated movie character render, expressive friendly eyes, clean fur or cloth texture, crisp studio rim lighting, no text, no watermark",
    },
    folk_warm: {
      label: "Warm Folk / Village / Baba Art",
      short: "Folk Warm",
      bgPrompt:
        "warm earthy Indian village folk story digital illustration, terracotta amber sunset glow, gentle dust and lamp warmth, layered scenic depth, no text, no watermark, no people",
      charPrompt:
        "warm earthy Indian folk story illustration, authentic traditional clothing, expressive serene posture, clean inked outlines and soft shading, no text, no watermark",
    },
  };

  const DEFAULT_SETTINGS = {
    workerUrl: "",
    appPin: "",
    cfModel: "@cf/black-forest-labs/flux-1-schnell",
    styleLock: "suspense_vector",
    geminiKey: "",
    geminiModel: "gemini-3.5-flash-lite",
    useWorkerGemini: false, };

  const state = {
    settings: loadSettings(),
    catalog: [],
    blobUrlCache: new Map(),
    imgCache: new Map(),
    demandBgs: [],
    demandChars: [],
    scenes: [],
    activeSceneIdx: 0,
    storyTitle: "Himalaya Rescue Demo",
    researchSummary: "",
  };

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings(next) {
    state.settings = { ...DEFAULT_SETTINGS, ...next };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch {}
    updateStyleBadge();
  }

  function toast(msg, ms = 3200) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), ms);
  }

  function getStyle() {
    return STYLE_PRESETS[state.settings.styleLock] || STYLE_PRESETS.suspense_vector;
  }

  function updateStyleBadge() {
    const badge = document.getElementById("activeStyleBadge");
    if (badge) badge.textContent = `🎨 Style: ${getStyle().short}`;
  }

  function switchTab(tabId) {
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabId);
    });
    document.querySelectorAll(".panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tabId}`);
    });
    if (tabId === "preview" && window.SceneStudio) {
      window.SceneStudio.refreshAllSelectors();
      window.SceneStudio.renderFrame();
    }
  }

  function workerBase() {
    return String(state.settings.workerUrl || "").trim().replace(/\/+$/, "");
  }

  async function workerFetch(route, options = {}) {
    const base = workerBase();
    if (!base) throw new Error("पहले ऊपर ⚙️ Settings में Cloudflare Worker URL डालें।");
    if (!state.settings.appPin) throw new Error("पहले ⚙️ Settings में App PIN डालें।");

    const res = await fetch(`${base}${route}`, {
      ...options,
      headers: {
        "X-App-Pin": state.settings.appPin,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      let detail = "";
      try {
        const j = await res.json();
        detail = j.error || JSON.stringify(j);
      } catch {
        detail = await res.text();
      }
      throw new Error(detail || `HTTP ${res.status}`);
    }
    return res;
  }

  async function workerJson(route, options = {}) {
    const res = await workerFetch(route, options);
    return res.json();
  }

  async function callGeminiJson(promptText) {
    const model = (state.settings.geminiModel || "gemini-3.5-flash-lite").trim();
    const payload = {
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
    };

    let data;
    if (state.settings.useWorkerGemini || !state.settings.geminiKey) {
      if (!workerBase()) {
        throw new Error("Settings में या तो Gemini API Key डालें या Worker Proxy चालू करें।");
      }
      data = await workerJson("/gemini", {
        method: "POST",
        body: JSON.stringify({ model, payload }),
      });
    } else {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(state.settings.geminiKey.trim())}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(`Gemini error (${res.status}): ${t.slice(0, 180)}`);
      }
      data = await res.json();
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    if (!rawText) throw new Error("Gemini से खाली जवाब मिला (model/quota जाँचें)।");
    const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    return JSON.parse(cleaned);
  }

  async function fetchLibraryBlobUrl(path) {
    if (state.blobUrlCache.has(path)) return state.blobUrlCache.get(path);
    const res = await workerFetch(`/library/file?path=${encodeURIComponent(path)}`);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    state.blobUrlCache.set(path, objUrl);
    return objUrl;
  }

  async function getAssetImage(id) {
    if (!id || id.startsWith("demo:")) return null;
    if (state.imgCache.has(id)) return state.imgCache.get(id);
    const item = state.catalog.find((x) => x.id === id);
    if (!item) return null;
    try {
      const src = await fetchLibraryBlobUrl(item.path);
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = src;
      });
      state.imgCache.set(id, img);
      return img;
    } catch {
      return null;
    }
  }

  async function syncCatalog(silent = false) {
    if (!workerBase() || !state.settings.appPin) return [];
    try {
      const res = await workerJson("/library/catalog");
      state.catalog = Array.isArray(res.items) ? res.items : [];
      if (window.AssetsStudio) window.AssetsStudio.renderGalleries();
      if (window.SceneStudio) {
        window.SceneStudio.renderDemandLists();
        window.SceneStudio.refreshAllSelectors();
      }
      if (!silent) toast(`गैलरी सिंक हो गई (${state.catalog.length} आइटम)।`);
      return state.catalog;
    } catch (e) {
      if (!silent) toast(`Sync error: ${e.message}`, 4500);
      return [];
    }
  }

  function populateSettingsForm() {
    const sel = document.getElementById("setStyleLock");
    sel.innerHTML = Object.entries(STYLE_PRESETS)
      .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
      .join("");
    document.getElementById("setWorkerUrl").value = state.settings.workerUrl;
    document.getElementById("setAppPin").value = state.settings.appPin;
    document.getElementById("setCfModel").value = state.settings.cfModel;
    sel.value = state.settings.styleLock;
    document.getElementById("setGeminiKey").value = state.settings.geminiKey;
    document.getElementById("setGeminiModel").value = state.settings.geminiModel;
    document.getElementById("setUseWorkerGemini").checked = state.settings.useWorkerGemini;
    document.getElementById("styleLockPreview").textContent =
      `BG नियम: ${getStyle().bgPrompt.slice(0, 110)}...`;
  }

  function openSettings() {
    populateSettingsForm();
    document.getElementById("settingsModal").classList.add("open");
  }
  function closeSettings() {
    document.getElementById("settingsModal").classList.remove("open");
  }

  function initCore() {
    updateStyleBadge();

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.getElementById("btnOpenSettings").addEventListener("click", openSettings);
    document.getElementById("btnCloseSettings").addEventListener("click", closeSettings);
    document.getElementById("btnCancelSettings").addEventListener("click", closeSettings);
    document.getElementById("setStyleLock").addEventListener("change", (e) => {
      const p = STYLE_PRESETS[e.target.value];
      if (p) document.getElementById("styleLockPreview").textContent = `BG नियम: ${p.bgPrompt.slice(0, 110)}...`;
    });

    document.getElementById("btnSaveSettings").addEventListener("click", () => {
      saveSettings({
        workerUrl: document.getElementById("setWorkerUrl").value.trim(),
        appPin: document.getElementById("setAppPin").value.trim(),
        cfModel: document.getElementById("setCfModel").value.trim() || DEFAULT_SETTINGS.cfModel,
        styleLock: document.getElementById("setStyleLock").value,
        geminiKey: document.getElementById("setGeminiKey").value.trim(),
        geminiModel: document.getElementById("setGeminiModel").value.trim() || DEFAULT_SETTINGS.geminiModel,
        useWorkerGemini: document.getElementById("setUseWorkerGemini").checked,
      });
      closeSettings();
      toast("Settings सेव हो गईं!");
      syncCatalog(true);
    });

    document.getElementById("btnTestConn").addEventListener("click", async () => {
      try {
        const h = await workerJson("/health");
        toast(
          `✓ Worker OK · GitHub: ${h.githubConfigured ? "ON" : "OFF"} · AI: ${h.aiConfigured ? "ON" : "OFF"}`,
          4200
        );
        syncCatalog(true);
      } catch (e) {
        toast(`Check Failed: ${e.message}`, 4500);
      }
    });

    document.getElementById("btnSyncCatalog").addEventListener("click", () => syncCatalog(false));

    document.getElementById("btnSaveProject").addEventListener("click", async () => {
      try {
        const slug = (state.storyTitle || "story")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_|_$/g, "") || `story_${Date.now().toString(36)}`;
        await workerJson("/project/save", {
          method: "POST",
          body: JSON.stringify({
            slug,
            project: {
              title: state.storyTitle,
              styleLock: state.settings.styleLock,
              researchSummary: state.researchSummary,
              demandBgs: state.demandBgs,
              demandChars: state.demandChars,
              scenes: state.scenes,
              updatedAt: new Date().toISOString(),
            },
          }),
        });
        toast("प्रोजेक्ट GitHub में सुरक्षित सेव हो गया!");
      } catch (e) {
        toast(`Save Error: ${e.message}`, 4500);
      }
    });

    if (workerBase() && state.settings.appPin) syncCatalog(true);
  }

  window.AppCore = {
    state,
    STYLE_PRESETS,
    getStyle,
    toast,
    switchTab,
    workerJson,
    callGeminiJson,
    fetchLibraryBlobUrl,
    getAssetImage,
    syncCatalog,
  };

  document.addEventListener("DOMContentLoaded", initCore);
})();
