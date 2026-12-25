(function () {
  const core = window.AppCore;
  if (!core) return;

  const LAST_JOB_KEY = "story_studio_last_render_v1";
  const WORKFLOW_NAME = "render.yml";
  const POLL_MS = 10000;

  let pollTimer = null;
  let pollingJobId = "";
  let isStarting = false;

  function el(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!n) return "";
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function getWorkerBase() {
    return String(core.state.settings.workerUrl || "")
      .trim()
      .replace(/\/+$/, "");
  }

  function getPin() {
    return String(core.state.settings.appPin || "").trim();
  }

  function buildRenderFileUrl(repoPath, download) {
    const base = getWorkerBase();
    const pin = getPin();
    return (
      `${base}/render/file?path=${encodeURIComponent(repoPath)}` +
      `&pin=${encodeURIComponent(pin)}` +
      (download ? "&download=1" : "")
    );
  }

  function extFromMime(mime) {
    const m = String(mime || "").toLowerCase();
    if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
    if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
    if (m.includes("ogg") || m.includes("opus")) return "ogg";
    return "wav";
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const res = String(fr.result || "");
        resolve(res.includes(",") ? res.split(",")[1] : res);
      };
      fr.onerror = () => reject(new Error("फ़ाइल पढ़ने में दिक़्क़त आई।"));
      fr.readAsDataURL(blob);
    });
  }

  function saveLastJob(info) {
    try {
      localStorage.setItem(LAST_JOB_KEY, JSON.stringify(info));
    } catch {}
  }

  function loadLastJob() {
    try {
      const raw = localStorage.getItem(LAST_JOB_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function makeJobId() {
    const ts = Date.now().toString(36);
    const rnd = Math.random().toString(36).slice(2, 6);
    return `job_${ts}_${rnd}`;
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    pollingJobId = "";
    const stopBtn = el("expStopPollBtn");
    if (stopBtn) stopBtn.style.display = "none";
  }

  function setStatus(html, color) {
    const box = el("expStatusBox");
    if (!box) return;
    box.style.display = "block";
    box.style.borderColor = color || "var(--border)";
    box.innerHTML = html;
  }

  function buildExportShell() {
    let host = el("exportSectionHost");
    if (!host) {
      const tab = el("tab-export");
      if (!tab) return;
      host = document.createElement("div");
      host.id = "exportSectionHost";
      host.style.marginTop = "16px";
      tab.appendChild(host);
    }

    const last = loadLastJob();

    host.innerHTML = `
      <div class="card" id="exportStudioCard">
        <h2>📦 1080×1920 Full HD MP4 रेंडर (GitHub Actions)</h2>
        <p class="sub">सीन, कैरेक्टर, बैकग्राउंड, वॉइसओवर और SFX GitHub Actions पर भेजे जाएँगे — वीडियो क्लाउड पर बनेगा (फ़ोन पर कोई लोड नहीं, आमतौर पर 2–5 मिनट लगते हैं)।</p>

        <div class="row">
          <div>
            <label>वीडियो नाम (Title Slug)</label>
            <input id="expTitle" placeholder="जैसे: lanka-dahan-part-1" value="${esc(core.state.storyTitle || "")}" />
          </div>
          <div>
            <label>फ़्रेम रेट (FPS)</label>
            <select id="expFps">
              <option value="24" selected>24 FPS (तेज़ व स्मूद)</option>
              <option value="30">30 FPS (ज्यादा स्मूद, थोड़ा ज़्यादा समय)</option>
            </select>
          </div>
        </div>

        <label style="display:flex; gap:6px; align-items:center; margin-top:10px; cursor:pointer;">
          <input type="checkbox" id="expIncludeSfx" checked style="width:auto;" />
          माहौल के SFX भी वीडियो ऑडियो में मिलाओ
        </label>

        <div class="row-tight" style="margin-top:12px;">
          <button class="btn btn-primary" id="expStartBtn">🚀 Full HD MP4 बनाओ</button>
          <button class="btn btn-cyan" id="expCheckBtn">🔄 स्टेटस चेक करें</button>
          <button class="btn btn-danger btn-sm" id="expStopPollBtn" style="display:none;">⏹ चेक रोकें</button>
        </div>

        <div style="margin-top:10px;">
          <label>Job ID (अंतिम रेंडर ट्रैक करने के लिए)</label>
          <input id="expJobId" placeholder="job_..." value="${esc(last ? last.jobId : "")}" />
        </div>

        <div id="expStatusBox" class="phase-box" style="display:none; margin-top:12px; font-size:13px; line-height:1.5;"></div>
        <div id="expResultVideo" style="margin-top:12px;"></div>

        <div class="divider"></div>
        <div class="row-tight" style="justify-content:space-between; align-items:center;">
          <h3 style="margin:0; font-size:14px;">🎞️ पहले बने HD वीडियो</h3>
          <button class="btn btn-sm" id="expListBtn">↻ लिस्ट रिफ़्रेश</button>
        </div>
        <div id="expVideoList" style="margin-top:10px;">
          <div class="hint">"लिस्ट रिफ़्रेश" दबाकर पुराने MP4 देखें और डाउनलोड करें।</div>
        </div>
      </div>
    `;

    el("expStartBtn").addEventListener("click", startRenderJob);
    el("expCheckBtn").addEventListener("click", () => {
      const jid = el("expJobId").value.trim();
      if (!jid) {
        core.toast("पहले कोई Job ID डालें या नया रेंडर शुरू करें।");
        return;
      }
      startPolling(jid);
    });
    el("expStopPollBtn").addEventListener("click", () => {
      stopPolling();
      core.toast("ऑटो स्टेटस चेक रोका गया।");
    });
    el("expListBtn").addEventListener("click", refreshVideoList);

    if (last && last.jobId) {
      setStatus(
        `पिछला जॉब मिला: <b>${esc(last.jobId)}</b> — प्रगति देखने के लिए <b>🔄 स्टेटस चेक करें</b> दबाएँ।`
      );
    }
  }

  function collectCatalogAssetsMap(scenes) {
    const map = {};
    const catalog = Array.isArray(core.state.catalog) ? core.state.catalog : [];
    const byId = new Map();
    for (const item of catalog) {
      if (item && item.id && item.path) byId.set(item.id, item.path);
    }
    for (const sc of scenes) {
      for (const ref of [sc.bgRef, sc.char1Ref, sc.char2Ref]) {
        if (ref && !ref.startsWith("demo:") && byId.has(ref)) {
          map[ref] = byId.get(ref);
        }
      }
    }
    return map;
  }

  function renderJobOutcome(data) {
    const resBox = el("expResultVideo");
    if (!data) return;

    const runLink = data.runUrl
      ? ` · <a href="${esc(data.runUrl)}" target="_blank" rel="noopener" style="color:#38bdf8;">GitHub Log</a>`
      : "";

    if (data.state === "done" && data.result && data.result.videoPath) {
      stopPolling();
      const r = data.result;
      const playUrl = buildRenderFileUrl(r.videoPath, false);
      const dlUrl = buildRenderFileUrl(r.videoPath, true);
      const sizeTxt = formatBytes(r.sizeBytes);
      const durTxt = r.durationSec ? `${r.durationSec}s` : "";

      setStatus(
        `✅ <b>Full HD वीडियो तैयार है!</b><br>` +
          `${esc(r.fileName || r.videoPath)} ${sizeTxt ? `· ${sizeTxt}` : ""} ${durTxt ? `· ${durTxt}` : ""}${runLink}`,
        "#22c55e"
      );

      if (resBox) {
        resBox.innerHTML = `
          <video controls playsinline preload="metadata" src="${esc(playUrl)}"
            style="width:100%; max-height:420px; border-radius:12px; background:#000; border:1px solid var(--border);"></video>
          <div class="row-tight" style="margin-top:8px;">
            <a class="btn btn-green" href="${esc(dlUrl)}" download="${esc(r.fileName || "story.mp4")}" style="text-decoration:none;">⬇ Full HD MP4 डाउनलोड</a>
            <a class="btn btn-sm" href="${esc(playUrl)}" target="_blank" rel="noopener" style="text-decoration:none;">↗ नई टैब में खोलें</a>
          </div>
        `;
      }
      refreshVideoList();
      return;
    }

    if (data.state === "failed") {
      stopPolling();
      const errMsg =
        (data.result && data.result.error) ||
        data.actionsError ||
        `Run conclusion: ${data.runConclusion || "failed"}`;
      setStatus(`❌ <b>रेंडर फेल हो गया:</b><br>${esc(errMsg)}${runLink}`, "#ef4444");
      return;
    }

    const labelMap = {
      queued: "⏳ कतार में है (GitHub सर्वर शुरू होने वाला है...)",
      in_progress: "🎬 1080×1920 वीडियो रेंडर हो रहा है (कृपया 2–5 मिनट प्रतीक्षा करें...)",
      finalizing: "📤 वीडियो फ़ाइल GitHub में सेव हो रही है...",
    };
    const msg = labelMap[data.state] || `⏳ स्थिति: ${esc(data.state)}`;
    const extra = data.actionsError ? `<br><small>${esc(data.actionsError)}</small>` : "";
    setStatus(
      `<b>Job:</b> ${esc(data.jobId)}<br>${msg}${runLink}${extra}`,
      "#f59e0b"
    );
  }

  async function checkJobStatusOnce(jobId) {
    try {
      const data = await core.workerJson(
        `/render/status?jobId=${encodeURIComponent(jobId)}`
      );
      renderJobOutcome(data);
    } catch (e) {
      setStatus(`⚠️ स्टेटस चेक एरर: ${esc(e.message)}`, "#f59e0b");
    }
  }

  function startPolling(jobId) {
    stopPolling();
    pollingJobId = jobId;
    const stopBtn = el("expStopPollBtn");
    if (stopBtn) stopBtn.style.display = "inline-flex";
    checkJobStatusOnce(jobId);
    pollTimer = setInterval(() => {
      if (pollingJobId !== jobId) return;
      checkJobStatusOnce(jobId);
    }, POLL_MS);
  }

  async function startRenderJob() {
    if (isStarting) return;
    if (!getWorkerBase() || !getPin()) {
      core.toast("पहले ऊपर ⚙️ Settings में Worker URL और App PIN डालें।");
      return;
    }
    const scenes = core.state.scenes || [];
    if (!scenes.length) {
      core.toast("पहले स्क्रिप्ट बनाएँ या कोई Demo लोड करें।");
      return;
    }

    stopPolling();
    isStarting = true;
    const btn = el("expStartBtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "⏳ डेटा भेजा जा रहा है...";
    }
    const resBox = el("expResultVideo");
    if (resBox) resBox.innerHTML = "";

    const jobId = makeJobId();
    const titleInput = el("expTitle").value.trim();
    const title = titleInput || core.state.storyTitle || "story";
    const fps = Number(el("expFps").value || 24);
    const includeSfx = Boolean(el("expIncludeSfx").checked);
    el("expJobId").value = jobId;

    try {
      const jobScenes = [];
      let sfxWarnings = 0;

      for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i];
        const dur = Math.max(2, Math.min(30, Number(sc.duration || 5)));
        const idxPad = String(i).padStart(3, "0");

        let voiceFile = "";
        let voiceB64 = sc.audioBase64 || "";
        if (!voiceB64 && sc.audioBlob) {
          voiceB64 = await blobToBase64(sc.audioBlob);
        }
        if (voiceB64) {
          const ext = extFromMime(sc.audioMime);
          voiceFile = `voice_${idxPad}.${ext}`;
          setStatus(`📤 सीन ${i + 1} / ${scenes.length} का वॉइसओवर अपलोड हो रहा है...`, "#38bdf8");
          await core.workerJson("/render/upload", {
            method: "POST",
            body: JSON.stringify({
              jobId,
              fileName: voiceFile,
              base64: voiceB64,
            }),
          });
        }

        let sfxFile = "";
        if (
          includeSfx &&
          sc.sfx &&
          sc.sfx !== "none" &&
          window.AudioStudio &&
          typeof window.AudioStudio.renderSfxWavBlob === "function"
        ) {
          try {
            setStatus(`🔊 सीन ${i + 1} / ${scenes.length} का SFX तैयार हो रहा है...`, "#38bdf8");
            const sfxBlob = await window.AudioStudio.renderSfxWavBlob(sc.sfx, dur);
            if (sfxBlob) {
              const sfxB64 = await blobToBase64(sfxBlob);
              sfxFile = `sfx_${idxPad}.wav`;
              await core.workerJson("/render/upload", {
                method: "POST",
                body: JSON.stringify({
                  jobId,
                  fileName: sfxFile,
                  base64: sfxB64,
                }),
              });
            }
          } catch {
            sfxWarnings++;
            sfxFile = "";
          }
        }

        jobScenes.push({
          pattern: sc.pattern || "wide",
          camera: sc.camera || "zoom_in",
          effect: sc.effect || "none",
          transition: sc.transition || "fade",
          duration: dur,
          bgRef: sc.bgRef || "",
          char1Ref: sc.char1Ref || "",
          char2Ref: sc.char2Ref || "",
          badgeTop: sc.badgeTop || "",
          badgeSub: sc.badgeSub || "",
          timerFrom: sc.timerFrom || "",
          timerTo: sc.timerTo || "",
          narration: sc.narration || "",
          voiceFile,
          sfxFile,
        });
      }

      const assetsMap = collectCatalogAssetsMap(jobScenes);
      const jobPayload = {
        jobId,
        title,
        fps,
        assets: assetsMap,
        scenes: jobScenes,
        createdAt: new Date().toISOString(),
      };

      setStatus("📋 प्रोजेक्ट डेटा (job.json) भेजा जा रहा है...", "#38bdf8");
      await core.workerJson("/render/upload", {
        method: "POST",
        body: JSON.stringify({
          jobId,
          fileName: "job.json",
          json: jobPayload,
        }),
      });

      setStatus("🚀 GitHub Actions रेंडर शुरू किया जा रहा है...", "#38bdf8");
      await core.workerJson("/render/start", {
        method: "POST",
        body: JSON.stringify({
          jobId,
          workflow: WORKFLOW_NAME,
        }),
      });

      saveLastJob({ jobId, title, startedAt: new Date().toISOString() });
      const warnNote = sfxWarnings ? ` (${sfxWarnings} SFX छोड़े गए)` : "";
      core.toast(`✓ रेंडर शुरू हो गया!${warnNote}`, 4200);
      startPolling(jobId);
    } catch (e) {
      setStatus(`❌ <b>रेंडर शुरू नहीं हुआ:</b><br>${esc(e.message)}`, "#ef4444");
      core.toast(`Export Error: ${e.message}`, 4800);
    } finally {
      isStarting = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "🚀 Full HD MP4 बनाओ";
      }
    }
  }

  async function refreshVideoList() {
    const box = el("expVideoList");
    if (!box) return;
    if (!getWorkerBase() || !getPin()) {
      box.innerHTML = '<div class="hint">पहले Settings में Worker URL और App PIN डालें।</div>';
      return;
    }
    box.innerHTML = '<div class="hint">लिस्ट लोड हो रही है...</div>';
    try {
      const data = await core.workerJson("/render/list");
      const videos = Array.isArray(data.videos) ? data.videos : [];
      if (!videos.length) {
        box.innerHTML = '<div class="hint">अभी कोई MP4 वीडियो नहीं बना है।</div>';
        return;
      }
      box.innerHTML = videos
        .map((v, i) => {
          const playUrl = buildRenderFileUrl(v.path, false);
          const dlUrl = buildRenderFileUrl(v.path, true);
          return `
            <div style="padding:10px; border-radius:10px; background:#0a1222; border:1px solid var(--border); margin-bottom:8px;">
              <div style="font-weight:700; font-size:12.5px; word-break:break-all;">${esc(v.name)}</div>
              <div class="hint" style="margin:2px 0 6px;">${esc(formatBytes(v.size))}</div>
              <div class="row-tight">
                <button class="btn btn-sm btn-cyan" data-exp-watch="${i}">▶ देखें</button>
                <a class="btn btn-sm btn-green" href="${esc(dlUrl)}" download="${esc(v.name)}" style="text-decoration:none;">⬇ डाउनलोड</a>
              </div>
              <div id="expWatchSlot-${i}" data-src="${esc(playUrl)}" style="margin-top:8px;"></div>
            </div>`;
        })
        .join("");

      box.querySelectorAll("[data-exp-watch]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-exp-watch");
          const slot = el(`expWatchSlot-${idx}`);
          if (!slot) return;
          if (slot.innerHTML) {
            slot.innerHTML = "";
            btn.textContent = "▶ देखें";
          } else {
            const src = slot.getAttribute("data-src");
            slot.innerHTML = `<video controls playsinline autoplay src="${esc(src)}" style="width:100%; max-height:360px; border-radius:10px; background:#000;"></video>`;
            btn.textContent = "✕ बंद";
          }
        });
      });
    } catch (e) {
      box.innerHTML = `<div class="hint" style="color:#f87171;">एरर: ${esc(e.message)}</div>`;
    }
  }

  function initExportStudio() {
    buildExportShell();
  }

  window.ExportStudio = {
    refreshVideoList,
    startRenderJob,
    checkJobStatusOnce,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initExportStudio);
  } else {
    initExportStudio();
  }
})();
