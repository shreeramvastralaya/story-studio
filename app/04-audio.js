(function () {
  const core = window.AppCore;
  if (!core) return;

  const AUDIO_SETTINGS_KEY = "story_studio_audio_v1";

  const DEFAULT_AUDIO_SETTINGS = {
    ttsModel: "gemini-3.8-flash-tts",
    voiceName: "Charon",
    toneHint: "",
    autoLockDuration: true,
    sfxVolume: 0.35,
    skipExisting: true,
  };

  const TTS_MODEL_SUGGESTIONS = [
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
  ];

  const VOICE_OPTIONS = [
    { id: "Charon", label: "Charon (गहरी कहानी-वाचन आवाज़)" },
    { id: "Orus", label: "Orus (गंभीर / दमदार)" },
    { id: "Kore", label: "Kore (साफ़ / संतुलित)" },
    { id: "Aoede", label: "Aoede (मुलायम / भावनात्मक)" },
    { id: "Puck", label: "Puck (तेज़ / जोश भरी)" },
    { id: "Zephyr", label: "Zephyr (हल्की / शांत)" },
    { id: "Fenrir", label: "Fenrir (उत्साही / नाटकीय)" },
    { id: "Leda", label: "Leda (सौम्य)" },
  ];

  const SFX_OPTIONS = [
    { id: "none", label: "कोई नहीं" },
    { id: "storm_wind", label: "तूफ़ान / तेज़ बर्फ़ीली हवा" },
    { id: "soft_wind", label: "शांत पहाड़ी / जंगल हवा" },
    { id: "drill_hum", label: "ड्रिल / भारी मशीन गूंज" },
    { id: "horse_hooves", label: "घोड़े की टाप" },
    { id: "arrow_whoosh", label: "तीर छूटने की आवाज़" },
    { id: "divine_bell", label: "मंदिर घंटी / दिव्य नाद" },
    { id: "tension_pulse", label: "सस्पेंस धड़कन" },
  ];

  let audioSettings = loadAudioSettings();
  let audioCtx = null;
  let activeAudioEl = null;
  let activeSfxStop = null;
  let batchRunning = false;
  let cancelBatch = false;
  let syncRunId = 0;

  function loadAudioSettings() {
    try {
      const raw = localStorage.getItem(AUDIO_SETTINGS_KEY);
      return raw ? { ...DEFAULT_AUDIO_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_AUDIO_SETTINGS };
    } catch {
      return { ...DEFAULT_AUDIO_SETTINGS };
    }
  }

  function saveAudioSettings() {
    try {
      localStorage.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(audioSettings));
    } catch {}
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function el(id) {
    return document.getElementById(id);
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function base64ToUint8(b64) {
    const clean = String(b64 || "").replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const res = String(fr.result || "");
        resolve(res.includes(",") ? res.split(",")[1] : res);
      };
      fr.onerror = () => reject(new Error("ऑडियो डेटा पढ़ने में दिक़्क़त आई।"));
      fr.readAsDataURL(blob);
    });
  }

  function parseSampleRate(mime) {
    const m = String(mime || "").match(/rate=(\d+)/i);
    const r = m ? parseInt(m[1], 10) : 24000;
    if (!Number.isFinite(r) || r < 8000 || r > 48000) return 24000;
    return r;
  }

  function writeAscii(view, offset, str) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  function pcm16ToWavBlob(pcmBytes, sampleRate) {
    // Agar data pehle se RIFF WAV hai to double-header na lagayein
    if (
      pcmBytes.length >= 4 &&
      pcmBytes[0] === 0x52 &&
      pcmBytes[1] === 0x49 &&
      pcmBytes[2] === 0x46 &&
      pcmBytes[3] === 0x46
    ) {
      return {
        blob: new Blob([pcmBytes], { type: "audio/wav" }),
        duration: null,
      };
    }
    const numChannels = 1;
    const bitsPerSample = 16;
    const blockAlign = (numChannels * bitsPerSample) / 8;
    const byteRate = sampleRate * blockAlign;
    const dataLen = pcmBytes.length;

    const header = new ArrayBuffer(44);
    const view = new DataView(header);
    writeAscii(view, 0, "RIFF");
    view.setUint32(4, 36 + dataLen, true);
    writeAscii(view, 8, "WAVE");
    writeAscii(view, 12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeAscii(view, 36, "data");
    view.setUint32(40, dataLen, true);

    return {
      blob: new Blob([header, pcmBytes], { type: "audio/wav" }),
      duration: dataLen / byteRate,
    };
  }

  function audioBufferToWavBlob(buffer) {
    const ch = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const pcm = new Uint8Array(ch.length * 2);
    const dv = new DataView(pcm.buffer);
    for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      dv.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return pcm16ToWavBlob(pcm, sr).blob;
  }

  function probeAudioDuration(url) {
    return new Promise((resolve) => {
      const a = new Audio();
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(tm);
        resolve(Number.isFinite(val) && val > 0 ? val : 0);
      };
      const tm = setTimeout(() => finish(0), 4000);
      a.preload = "metadata";
      a.onloadedmetadata = () => finish(a.duration);
      a.onerror = () => finish(0);
      a.src = url;
    });
  }

  function revokeSceneAudio(sc) {
    if (sc && sc.audioUrl) {
      try {
        URL.revokeObjectURL(sc.audioUrl);
      } catch {}
    }
  }

  async function applyAudioToScene(sc, blob, mimeType, knownDuration, sourceLabel) {
    revokeSceneAudio(sc);
    const url = URL.createObjectURL(blob);
    let dur = Number(knownDuration || 0);
    if (!(dur > 0)) dur = await probeAudioDuration(url);
    const b64 = await blobToBase64(blob);

    sc.audioUrl = url;
    sc.audioBlob = blob;
    sc.audioBase64 = b64;
    sc.audioMime = mimeType || blob.type || "audio/wav";
    sc.audioDuration = dur > 0 ? Number(dur.toFixed(2)) : 0;
    sc.audioSource = sourceLabel || "tts";

    if (audioSettings.autoLockDuration && sc.audioDuration > 0) {
      sc.duration = Math.max(2, Math.min(30, Math.ceil(sc.audioDuration + 0.35)));
    }
  }

  async function callGeminiTts(text) {
    const model = String(audioSettings.ttsModel || "gemini-3.8-flash-tts").trim();
    const voiceName = String(audioSettings.voiceName || "Charon").trim();
    const hint = String(audioSettings.toneHint || "").trim();
    const promptText = hint ? `${hint}\n\n${text}` : text;

    const payload = {
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    };

    const s = core.state.settings || {};
    let data;
    if (s.useWorkerGemini || !s.geminiKey) {
      if (!s.workerUrl) {
        throw new Error("Settings में Gemini API Key डालें या Worker Proxy चालू करें।");
      }
      data = await core.workerJson("/gemini", {
        method: "POST",
        body: JSON.stringify({ model, payload }),
      });
    } else {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(s.geminiKey.trim())}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(`TTS error (${res.status}): ${t.slice(0, 220)}`);
      }
      data = await res.json();
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find(
      (p) => (p.inlineData && p.inlineData.data) || (p.inline_data && p.inline_data.data)
    );
    if (!audioPart) {
      throw new Error("TTS मॉडल से ऑडियो नहीं मिला (मॉडल नाम, कोटा या API Key जाँचें)।");
    }

    const inline = audioPart.inlineData || audioPart.inline_data;
    const rawMime = String(inline.mimeType || inline.mime_type || "audio/L16;rate=24000");
    const rawBytes = base64ToUint8(inline.data);

    if (/pcm|l16/i.test(rawMime)) {
      const sr = parseSampleRate(rawMime);
      const { blob, duration } = pcm16ToWavBlob(rawBytes, sr);
      return { blob, mimeType: "audio/wav", duration };
    }
    const blob = new Blob([rawBytes], { type: rawMime || "audio/wav" });
    return { blob, mimeType: blob.type || rawMime, duration: 0 };
  }

  // ---------------- PROCEDURAL WEB AUDIO SFX ENGINE ----------------

  function ensureAudioCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw new Error("यह ब्राउज़र Web Audio सपोर्ट नहीं करता।");
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function makeNoiseBuffer(ctx, durationSec) {
    const sr = ctx.sampleRate;
    const len = Math.max(1, Math.floor(sr * durationSec));
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      d[i] = white * 0.45 + last * 1.4;
    }
    return buf;
  }

  function buildSfxGraph(ctx, sfxType, durationSec, volume, dest) {
    const master = ctx.createGain();
    const vol = Math.max(0.01, Math.min(1, Number(volume || 0.35)));
    master.gain.setValueAtTime(vol, ctx.currentTime);
    master.connect(dest);

    const stoppable = [];
    const t0 = ctx.currentTime;
    const dur = Math.max(0.8, Number(durationSec || 5));

    if (sfxType === "storm_wind" || sfxType === "soft_wind") {
      const src = ctx.createBufferSource();
      src.buffer = makeNoiseBuffer(ctx, dur);
      const filter = ctx.createBiquadFilter();
      filter.type = sfxType === "storm_wind" ? "bandpass" : "lowpass";
      filter.frequency.setValueAtTime(sfxType === "storm_wind" ? 520 : 320, t0);
      filter.Q.setValueAtTime(sfxType === "storm_wind" ? 1.8 : 0.9, t0);

      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(sfxType === "storm_wind" ? 0.38 : 0.16, t0);
      lfoGain.gain.setValueAtTime(sfxType === "storm_wind" ? 280 : 110, t0);
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      const g = ctx.createGain();
      const peak = sfxType === "storm_wind" ? 0.95 : 0.42;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.35);
      g.gain.setValueAtTime(peak, Math.max(t0 + 0.4, t0 + dur - 0.4));
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      src.connect(filter);
      filter.connect(g);
      g.connect(master);

      src.start(t0);
      lfo.start(t0);
      src.stop(t0 + dur);
      lfo.stop(t0 + dur);
      stoppable.push(src, lfo);
    } else if (sfxType === "drill_hum") {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(92, t0);
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.setValueAtTime(14, t0);
      lg.gain.setValueAtTime(8, t0);
      lfo.connect(lg);
      lg.connect(osc.frequency);

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(360, t0);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.45, t0 + 0.25);
      g.gain.setValueAtTime(0.45, Math.max(t0 + 0.3, t0 + dur - 0.3));
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      osc.connect(lp);
      lp.connect(g);
      g.connect(master);
      osc.start(t0);
      lfo.start(t0);
      osc.stop(t0 + dur);
      lfo.stop(t0 + dur);
      stoppable.push(osc, lfo);
    } else if (sfxType === "horse_hooves") {
      const noiseBuf = makeNoiseBuffer(ctx, 0.08);
      let cursor = 0.08;
      while (cursor < dur - 0.1) {
        const offsets = [0, 0.11, 0.24];
        for (const off of offsets) {
          const hit = t0 + cursor + off;
          if (hit >= t0 + dur - 0.05) break;
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.setValueAtTime(off === 0.24 ? 760 : 540, hit);
          bp.Q.setValueAtTime(3.2, hit);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.75, hit);
          g.gain.exponentialRampToValueAtTime(0.001, hit + 0.075);
          src.connect(bp);
          bp.connect(g);
          g.connect(master);
          src.start(hit);
          src.stop(hit + 0.08);
          stoppable.push(src);
        }
        cursor += 0.52;
      }
    } else if (sfxType === "arrow_whoosh") {
      const src = ctx.createBufferSource();
      src.buffer = makeNoiseBuffer(ctx, 0.65);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.setValueAtTime(2.6, t0);
      bp.frequency.setValueAtTime(2800, t0);
      bp.frequency.exponentialRampToValueAtTime(340, t0 + 0.55);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(1.1, t0 + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.62);
      src.connect(bp);
      bp.connect(g);
      g.connect(master);
      src.start(t0);
      src.stop(t0 + 0.64);
      stoppable.push(src);
    } else if (sfxType === "divine_bell") {
      const freqs = [432, 864, 1296];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(f, t0);
        const g = ctx.createGain();
        const amp = idx === 0 ? 0.5 : idx === 1 ? 0.24 : 0.11;
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.025);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + Math.min(dur, 4.2 - idx * 0.6));
        osc.connect(g);
        g.connect(master);
        osc.start(t0);
        osc.stop(t0 + Math.min(dur, 4.3));
        stoppable.push(osc);
      });
    } else if (sfxType === "tension_pulse") {
      let cursor = 0.05;
      while (cursor < dur - 0.18) {
        for (const sub of [0, 0.22]) {
          const hit = t0 + cursor + sub;
          if (hit >= t0 + dur - 0.05) break;
          const osc = ctx.createOscillator();
          osc.type = "sine";
          osc.frequency.setValueAtTime(sub === 0 ? 78 : 62, hit);
          osc.frequency.exponentialRampToValueAtTime(34, hit + 0.18);
          const g = ctx.createGain();
          g.gain.setValueAtTime(sub === 0 ? 0.8 : 0.52, hit);
          g.gain.exponentialRampToValueAtTime(0.001, hit + 0.19);
          osc.connect(g);
          g.connect(master);
          osc.start(hit);
          osc.stop(hit + 0.2);
          stoppable.push(osc);
        }
        cursor += 0.92;
      }
    }

    return () => {
      stoppable.forEach((n) => {
        try {
          n.stop();
        } catch {}
      });
      try {
        master.disconnect();
      } catch {}
    };
  }

  function stopSfx() {
    if (activeSfxStop) {
      try {
        activeSfxStop();
      } catch {}
      activeSfxStop = null;
    }
  }

  function playSfxLive(sfxType, durationSec) {
    stopSfx();
    if (!sfxType || sfxType === "none") return;
    try {
      const ctx = ensureAudioCtx();
      activeSfxStop = buildSfxGraph(ctx, sfxType, durationSec, audioSettings.sfxVolume, ctx.destination);
    } catch (e) {
      core.toast(`SFX Error: ${e.message}`);
    }
  }

  async function renderSfxWavBlob(sfxType, durationSec) {
    if (!sfxType || sfxType === "none") return null;
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Off) return null;
    const sr = 24000;
    const dur = Math.max(0.8, Number(durationSec || 5));
    const offCtx = new Off(1, Math.ceil(sr * dur), sr);
    buildSfxGraph(offCtx, sfxType, dur, audioSettings.sfxVolume, offCtx.destination);
    const buf = await offCtx.startRendering();
    return audioBufferToWavBlob(buf);
  }

  function stopAllAudio() {
    syncRunId++;
    stopSfx();
    if (activeAudioEl) {
      try {
        activeAudioEl.pause();
        activeAudioEl.currentTime = 0;
      } catch {}
      activeAudioEl = null;
    }
  }

  function playSceneVoice(idx, includeSfx) {
    const sc = core.state.scenes[idx];
    if (!sc) return;
    stopAllAudio();
    if (includeSfx && sc.sfx && sc.sfx !== "none") {
      playSfxLive(sc.sfx, sc.audioDuration || sc.duration || 5);
    }
    if (!sc.audioUrl) {
      if (!includeSfx || !sc.sfx || sc.sfx === "none") {
        core.toast(`सीन ${idx + 1} में अभी कोई ऑडियो नहीं है।`);
      }
      return;
    }
    const a = new Audio(sc.audioUrl);
    activeAudioEl = a;
    a.onended = () => {
      if (activeAudioEl === a) activeAudioEl = null;
      stopSfx();
    };
    a.onerror = () => {
      if (activeAudioEl === a) activeAudioEl = null;
      stopSfx();
      core.toast("ऑडियो चलने में समस्या आई।");
    };
    a.play().catch((e) => core.toast(`प्ले एरर: ${e.message}`));
  }

  function clickById(id) {
    const node = document.getElementById(id);
    if (node) node.click();
  }

  async function playStoryWithAudio(openPreview) {
    const scenes = core.state.scenes || [];
    if (!scenes.length) {
      core.toast("पहले कोई स्क्रिप्ट बनाएँ या Demo लोड करें।");
      return;
    }
    stopAllAudio();
    const myRun = syncRunId;

    if (openPreview) {
      core.switchTab("preview");
      await sleep(100);
    }

    for (let i = 0; i < scenes.length; i++) {
      if (syncRunId !== myRun) return;
      const sc = scenes[i];

      if (openPreview) {
        clickById("btnPause");
        core.state.activeSceneIdx = i;
        const row = document.querySelector(`.scene-list-item[data-scene-idx="${i}"]`);
        if (row) row.click();
        await sleep(60);
        clickById("btnPlayScene");
      }

      const waitMs = await new Promise((resolve) => {
        const durSec = Math.max(2, Number(sc.duration || 5));
        if (sc.sfx && sc.sfx !== "none") {
          playSfxLive(sc.sfx, sc.audioDuration || durSec);
        }
        if (sc.audioUrl) {
          const a = new Audio(sc.audioUrl);
          activeAudioEl = a;
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            clearTimeout(tm);
            if (activeAudioEl === a) activeAudioEl = null;
            stopSfx();
            resolve(260);
          };
          const tm = setTimeout(finish, (Math.max(sc.audioDuration || 0, durSec) + 2) * 1000);
          a.onended = finish;
          a.onerror = finish;
          a.play().catch(finish);
        } else {
          setTimeout(() => {
            stopSfx();
            resolve(100);
          }, durSec * 1000);
        }
      });

      if (syncRunId !== myRun) return;
      await sleep(waitMs);
    }

    stopSfx();
    if (openPreview) clickById("btnPause");
    if (syncRunId === myRun) core.toast("पूरी कहानी ऑडियो के साथ समाप्त हुई!");
  }

  function suggestSfxForScene(sc) {
    if (!sc) return "none";
    const eff = String(sc.effect || "");
    const pat = String(sc.pattern || "");
    const txt = String(sc.narration || "").toLowerCase();
    if (eff === "snow" || eff === "rain" || txt.includes("तूफ़ान") || txt.includes("बारिश")) return "storm_wind";
    if (eff === "divine_glow" || txt.includes("कृष्ण") || txt.includes("मंदिर") || txt.includes("शिव") || txt.includes("राम")) return "divine_bell";
    if (txt.includes("तीर") || txt.includes("बाण") || txt.includes("धनुष")) return "arrow_whoosh";
    if (txt.includes("घोड़ा") || txt.includes("घोड़े") || pat === "travel") return "horse_hooves";
    if (txt.includes("ड्रिल") || txt.includes("मशीन")) return "drill_hum";
    if (pat === "twist" || pat === "time_jump" || pat === "split_vertical") return "tension_pulse";
    return "soft_wind";
  }

  function autoAssignAllSfx() {
    const scenes = core.state.scenes || [];
    scenes.forEach((sc) => {
      sc.sfx = suggestSfxForScene(sc);
    });
    renderAudioStudio();
    core.toast("सभी सीन के लिए माहौल के अनुसार SFX सेट हो गए!");
  }

  async function generateSingleTts(idx) {
    const sc = core.state.scenes[idx];
    if (!sc) return;
    const text = String(sc.narration || "").trim();
    if (!text) {
      core.toast(`सीन ${idx + 1} में वॉइसओवर लाइन खाली है।`);
      return;
    }
    const status = el(`audStatus-${idx}`);
    if (status) status.textContent = "⏳ बन रहा है...";
    try {
      const res = await callGeminiTts(text);
      await applyAudioToScene(sc, res.blob, res.mimeType, res.duration, "tts");
      if (window.SceneStudio) window.SceneStudio.refreshAllSelectors();
      renderAudioStudio();
      core.toast(`✓ सीन ${idx + 1} वॉइसओवर तैयार (${sc.audioDuration || "?"}s)!`);
    } catch (e) {
      if (status) status.textContent = `❌ ${e.message.slice(0, 60)}`;
      core.toast(`सीन ${idx + 1} TTS Error: ${e.message}`, 4800);
    }
  }

  async function generateAllTts() {
    if (batchRunning) {
      cancelBatch = true;
      core.toast("अगले सीन से पहले रुक जाएगा...");
      return;
    }
    const scenes = core.state.scenes || [];
    if (!scenes.length) {
      core.toast("पहले कोई स्क्रिप्ट बनाएँ या Demo लोड करें।");
      return;
    }
    batchRunning = true;
    cancelBatch = false;
    const btn = el("audGenAllBtn");
    if (btn) btn.textContent = "⏹ बैच रोकें";

    let okCount = 0;
    let failCount = 0;
    for (let i = 0; i < scenes.length; i++) {
      if (cancelBatch) break;
      const sc = scenes[i];
      if (!String(sc.narration || "").trim()) continue;
      if (audioSettings.skipExisting && sc.audioUrl) continue;

      const prog = el("audBatchInfo");
      if (prog) prog.textContent = `सीन ${i + 1} / ${scenes.length} का वॉइसओवर बन रहा है...`;
      try {
        const res = await callGeminiTts(String(sc.narration).trim());
        await applyAudioToScene(sc, res.blob, res.mimeType, res.duration, "tts");
        okCount++;
        renderAudioCardsOnly();
      } catch (e) {
        failCount++;
        core.toast(`सीन ${i + 1} रुका: ${e.message}`, 4200);
        if (/429|quota|403|401/i.test(e.message)) {
          if (prog) prog.textContent = `सीन ${i + 1} पर कोटा/की एरर आया — बैच रोका गया।`;
          break;
        }
      }
      if (i < scenes.length - 1 && !cancelBatch) {
        await sleep(1600);
      }
    }

    batchRunning = false;
    if (window.SceneStudio) window.SceneStudio.refreshAllSelectors();
    renderAudioStudio();
    const prog = el("audBatchInfo");
    if (prog) prog.textContent = `पूर्ण: ${okCount} बने, ${failCount} फेल।`;
    core.toast(`वॉइसओवर बैच पूरा (${okCount} तैयार, ${failCount} फेल)।`);
  }

  function buildAudioTabShell() {
    const tab = el("tab-export");
    if (!tab) return;
    tab.innerHTML = `
      <div class="card" id="audioStudioCard">
        <h2>🎙️ Phase 2: हिंदी वॉइसओवर & SFX स्टूडियो</h2>
        <p class="sub">हर सीन के लिए अलग आवाज़ बनाएँ (या फ़ोन से MP3/WAV अपलोड करें)। आवाज़ की असली लंबाई से सीन का समय अपने-आप लॉक होगा।</p>

        <div class="row">
          <div>
            <label>TTS मॉडल ID (बदलने योग्य)</label>
            <input id="audTtsModel" list="audTtsModelList" value="${esc(audioSettings.ttsModel)}" />
            <datalist id="audTtsModelList">
              ${TTS_MODEL_SUGGESTIONS.map((m) => `<option value="${esc(m)}"></option>`).join("")}
            </datalist>
          </div>
          <div>
            <label>वॉइस चुनें</label>
            <select id="audVoice">
              ${VOICE_OPTIONS.map(
                (v) =>
                  `<option value="${esc(v.id)}" ${v.id === audioSettings.voiceName ? "selected" : ""}>${esc(
                    v.label
                  )}</option>`
              ).join("")}
            </select>
          </div>
          <div>
            <label>SFX वॉल्यूम (<span id="audSfxVolVal">${Math.round(audioSettings.sfxVolume * 100)}</span>%)</label>
            <input type="range" id="audSfxVol" min="5" max="100" value="${Math.round(audioSettings.sfxVolume * 100)}" />
          </div>
        </div>

        <label>बोलने का निर्देश (ऑप्शनल — खाली रखें तो सिर्फ़ सीन लाइन पढ़ी जाएगी)</label>
        <input id="audToneHint" placeholder="जैसे: गंभीर और साफ़ कहानी-वाचन लहज़े में हिंदी पढ़ें:" value="${esc(audioSettings.toneHint)}" />

        <div class="row-tight" style="margin-top:10px; gap:14px;">
          <label style="display:flex; gap:6px; align-items:center; margin:0; cursor:pointer;">
            <input type="checkbox" id="audAutoLock" ${audioSettings.autoLockDuration ? "checked" : ""} style="width:auto;" />
            ऑडियो लंबाई से सीन समय ऑटो-लॉक
          </label>
          <label style="display:flex; gap:6px; align-items:center; margin:0; cursor:pointer;">
            <input type="checkbox" id="audSkipExisting" ${audioSettings.skipExisting ? "checked" : ""} style="width:auto;" />
            जो सीन बन चुके हैं उन्हें छोड़ो
          </label>
        </div>

        <div class="row-tight" style="margin-top:12px;">
          <button class="btn btn-primary" id="audGenAllBtn">✨ सभी सीन का TTS बनाओ</button>
          <button class="btn btn-cyan" id="audAutoSfxBtn">🪄 मूड से ऑटो SFX</button>
          <button class="btn btn-green" id="audPlayPreviewSyncBtn">🎬 प्रीव्यू + आवाज़ चलाओ</button>
          <button class="btn" id="audPlayAudioOnlyBtn">▶ सिर्फ़ ऑडियो कहानी</button>
          <button class="btn btn-danger btn-sm" id="audStopAllBtn">⏹ रोको</button>
        </div>
        <div class="hint" id="audBatchInfo" style="margin-top:8px;">नोट: कोटा या 404 एरर आने पर मॉडल ID बदलें या हर सीन में सीधे फ़ोन से रिकॉर्डिंग/MP3 अपलोड करें।</div>

        <div class="divider"></div>
        <div id="audSceneList"></div>
      </div>

      <div id="exportSectionHost" style="margin-top:16px;">
        <div class="card">
          <h2>📦 अगला स्टेप: 1080×1920 Full HD MP4 रेंडर</h2>
          <div class="phase-box">
            <b>05-export.js + .github/workflows/render.yml</b> — वॉइसओवर और SFX पास होते ही अगले स्टेप में यहाँ एक-क्लिक MP4 रेंडर और डाउनलोड पैनल जुड़ जाएगा।
          </div>
        </div>
      </div>
    `;

    el("audTtsModel").addEventListener("change", (e) => {
      audioSettings.ttsModel = e.target.value.trim() || DEFAULT_AUDIO_SETTINGS.ttsModel;
      saveAudioSettings();
    });
    el("audVoice").addEventListener("change", (e) => {
      audioSettings.voiceName = e.target.value;
      saveAudioSettings();
    });
    el("audToneHint").addEventListener("input", (e) => {
      audioSettings.toneHint = e.target.value;
      saveAudioSettings();
    });
    el("audSfxVol").addEventListener("input", (e) => {
      const pct = Number(e.target.value || 35);
      audioSettings.sfxVolume = pct / 100;
      el("audSfxVolVal").textContent = String(pct);
      saveAudioSettings();
    });
    el("audAutoLock").addEventListener("change", (e) => {
      audioSettings.autoLockDuration = e.target.checked;
      saveAudioSettings();
    });
    el("audSkipExisting").addEventListener("change", (e) => {
      audioSettings.skipExisting = e.target.checked;
      saveAudioSettings();
    });

    el("audGenAllBtn").addEventListener("click", generateAllTts);
    el("audAutoSfxBtn").addEventListener("click", autoAssignAllSfx);
    el("audPlayPreviewSyncBtn").addEventListener("click", () => playStoryWithAudio(true));
    el("audPlayAudioOnlyBtn").addEventListener("click", () => playStoryWithAudio(false));
    el("audStopAllBtn").addEventListener("click", () => {
      stopAllAudio();
      clickById("btnPause");
    });
  }

  function renderAudioCardsOnly() {
    const host = el("audSceneList");
    if (!host) return;
    const scenes = core.state.scenes || [];
    if (!scenes.length) {
      host.innerHTML = '<div class="hint">पहले टैब 1 से स्क्रिप्ट बनाएँ या कोई Demo लोड करें।</div>';
      return;
    }

    const totalSec = scenes.reduce((acc, s) => acc + Math.max(2, Number(s.duration || 5)), 0);
    const readyCount = scenes.filter((s) => Boolean(s.audioUrl)).length;

    const summary = `<div class="hint" style="margin-bottom:10px;">कुल सीन: <b>${scenes.length}</b> · आवाज़ तैयार: <b>${readyCount}</b> · कुल अनुमानित समय: <b>${totalSec}s</b></div>`;

    const cards = scenes
      .map((sc, i) => {
        const badge = sc.audioUrl
          ? `<span class="badge badge-ok">✓ ${sc.audioSource === "upload" ? "अपलोड" : "TTS"} · ${sc.audioDuration || "?"}s</span>`
          : '<span class="badge badge-miss">बाकी</span>';
        const sfxOpts = SFX_OPTIONS.map(
          (o) => `<option value="${esc(o.id)}" ${(sc.sfx || "none") === o.id ? "selected" : ""}>${esc(o.label)}</option>`
        ).join("");
        return `
          <div style="padding:11px; border-radius:12px; background:#0a1222; border:1px solid var(--border); margin-bottom:10px;">
            <div class="row-tight" style="justify-content:space-between; margin-bottom:6px;">
              <b style="color:var(--amber); font-size:13px;">सीन ${i + 1} · समय ${esc(sc.duration || 5)}s</b>
              <span id="audStatus-${i}">${badge}</span>
            </div>
            <textarea data-aud-text="${i}" style="min-height:52px; font-size:12.5px;">${esc(sc.narration || "")}</textarea>
            <div class="row" style="margin-top:8px;">
              <div>
                <select data-aud-sfx="${i}">${sfxOpts}</select>
              </div>
              <div class="row-tight" style="flex:0 0 auto;">
                <button class="btn btn-sm" data-aud-sfx-test="${i}">🔊 SFX</button>
              </div>
            </div>
            <div class="row-tight" style="margin-top:8px;">
              <button class="btn btn-primary btn-sm" data-aud-gen="${i}">🎙️ TTS बनाओ</button>
              <label class="btn btn-sm" style="margin:0; cursor:pointer;">
                📁 MP3/WAV
                <input type="file" accept="audio/*" data-aud-up="${i}" hidden />
              </label>
              <button class="btn btn-green btn-sm" data-aud-play="${i}" ${sc.audioUrl ? "" : "disabled"}>▶ सुनें</button>
              <button class="btn btn-danger btn-sm" data-aud-del="${i}" ${sc.audioUrl ? "" : "disabled"}>🗑️</button>
            </div>
          </div>`;
      })
      .join("");

    host.innerHTML = summary + cards;

    host.querySelectorAll("[data-aud-text]").forEach((ta) => {
      ta.addEventListener("input", () => {
        const idx = Number(ta.getAttribute("data-aud-text"));
        if (core.state.scenes[idx]) core.state.scenes[idx].narration = ta.value;
      });
    });

    host.querySelectorAll("[data-aud-sfx]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const idx = Number(sel.getAttribute("data-aud-sfx"));
        if (core.state.scenes[idx]) core.state.scenes[idx].sfx = sel.value;
      });
    });

    host.querySelectorAll("[data-aud-sfx-test]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-aud-sfx-test"));
        const sc = core.state.scenes[idx];
        playSfxLive(sc ? sc.sfx : "none", 3);
      });
    });

    host.querySelectorAll("[data-aud-gen]").forEach((btn) => {
      btn.addEventListener("click", () => generateSingleTts(Number(btn.getAttribute("data-aud-gen"))));
    });

    host.querySelectorAll("[data-aud-up]").forEach((inp) => {
      inp.addEventListener("change", async (e) => {
        const idx = Number(inp.getAttribute("data-aud-up"));
        const file = e.target.files && e.target.files[0];
        if (!file || !core.state.scenes[idx]) return;
        try {
          await applyAudioToScene(core.state.scenes[idx], file, file.type || "audio/mpeg", 0, "upload");
          if (window.SceneStudio) window.SceneStudio.refreshAllSelectors();
          renderAudioStudio();
          core.toast(`✓ सीन ${idx + 1} ऑडियो अपलोड हो गया (${core.state.scenes[idx].audioDuration || "?"}s)!`);
        } catch (err) {
          core.toast(`अपलोड एरर: ${err.message}`);
        }
        e.target.value = "";
      });
    });

    host.querySelectorAll("[data-aud-play]").forEach((btn) => {
      btn.addEventListener("click", () => playSceneVoice(Number(btn.getAttribute("data-aud-play")), true));
    });

    host.querySelectorAll("[data-aud-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-aud-del"));
        const sc = core.state.scenes[idx];
        if (!sc) return;
        stopAllAudio();
        revokeSceneAudio(sc);
        sc.audioUrl = "";
        sc.audioBlob = null;
        sc.audioBase64 = "";
        sc.audioDuration = 0;
        sc.audioSource = "";
        renderAudioStudio();
        core.toast(`सीन ${idx + 1} का ऑडियो हटाया गया।`);
      });
    });
  }

  function renderAudioStudio() {
    if (!el("audioStudioCard")) buildAudioTabShell();
    renderAudioCardsOnly();
  }

  function initAudioStudio() {
    buildAudioTabShell();
    renderAudioCardsOnly();

    document.querySelectorAll('.tab-btn[data-tab="export"]').forEach((btn) => {
      btn.addEventListener("click", () => renderAudioStudio());
    });

    const pauseBtn = el("btnPause");
    if (pauseBtn) {
      pauseBtn.addEventListener("click", () => stopAllAudio());
    }
  }

  window.AudioStudio = {
    renderAudioStudio,
    renderSfxWavBlob,
    playStoryWithAudio,
    stopAllAudio,
    getAudioSettings: () => ({ ...audioSettings }),
  };

  document.addEventListener("DOMContentLoaded", initAudioStudio);
})();
