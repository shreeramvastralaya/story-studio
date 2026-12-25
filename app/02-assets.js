(function () {
  const core = window.AppCore;

  let currentBgDataUrl = "";
  let rawCharDataUrl = "";
  let processedCharDataUrl = "";
  let cutoutTimer = null;

  const BG_DIMS = {
    "9:16": { aiW: 576, aiH: 1024, outW: 720, outH: 1280 },
    "16:9": { aiW: 1024, aiH: 576, outW: 1280, outH: 720 },
  };

  const CHAR_DIMS = {
    "1:1": { aiW: 1024, aiH: 1024 },
    "3:4": { aiW: 768, aiH: 1024 },
  };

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

  function parseTags(str) {
    return String(str || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("इमेज लोड नहीं हो सकी।"));
      img.src = src;
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("फ़ाइल पढ़ने में दिक़्क़त आई।"));
      reader.readAsDataURL(file);
    });
  }

  // Bina khinche / pichke exact 9:16 ya 16:9 crop + resize
  async function fitCropToRatio(srcDataUrl, ratio) {
    const dim = BG_DIMS[ratio] || BG_DIMS["9:16"];
    const img = await loadImage(srcDataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = dim.outW;
    canvas.height = dim.outH;
    const ctx = canvas.getContext("2d");

    const targetAspect = dim.outW / dim.outH;
    const srcAspect = img.naturalWidth / img.naturalHeight;
    let sx = 0;
    let sy = 0;
    let sw = img.naturalWidth;
    let sh = img.naturalHeight;

    if (srcAspect > targetAspect) {
      sw = img.naturalHeight * targetAspect;
      sx = (img.naturalWidth - sw) / 2;
    } else if (srcAspect < targetAspect) {
      sh = img.naturalWidth / targetAspect;
      sy = (img.naturalHeight - sh) / 2;
    }

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dim.outW, dim.outH);
    return canvas.toDataURL("image/jpeg", 0.9);
  }

  function setBgPreview(dataUrl) {
    currentBgDataUrl = dataUrl || "";
    const box = el("bgPreviewBox");
    if (!box) return;
    if (currentBgDataUrl) {
      box.innerHTML = `<img src="${currentBgDataUrl}" alt="Background Preview" />`;
      el("btnSaveBg").disabled = false;
    } else {
      box.innerHTML =
        '<span class="hint">यहाँ बना हुआ साफ़ 9:16 या 16:9 बैकग्राउंड दिखेगा (बिना खिंचे/पिचके)।</span>';
      el("btnSaveBg").disabled = true;
    }
  }

  function setCharPreview(dataUrl) {
    processedCharDataUrl = dataUrl || "";
    const box = el("charPreviewBox");
    if (!box) return;
    if (processedCharDataUrl) {
      box.innerHTML = `<img src="${processedCharDataUrl}" alt="Character Cutout Preview" />`;
      el("btnSaveChar").disabled = false;
    } else {
      box.innerHTML =
        '<span class="hint">चेकरबोर्ड दिख रहा है = वह हिस्सा पूरी तरह पारदर्शी (गायब) होगा।</span>';
      el("btnSaveChar").disabled = true;
    }
  }

  function colorDist(r1, g1, b1, r2, g2, b2) {
    const dr = r1 - r2;
    const dg = g1 - g2;
    const db = b1 - b2;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function sampleCornerColor(data, w, h, mode) {
    const patch = Math.min(8, Math.floor(Math.min(w, h) / 6));
    const corners = [
      [0, 0],
      [w - patch, 0],
      [0, h - patch],
      [w - patch, h - patch],
    ];
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let count = 0;

    for (const [cx, cy] of corners) {
      for (let y = cy; y < cy + patch; y++) {
        for (let x = cx; x < cx + patch; x++) {
          const i = (y * w + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          if (mode === "green") {
            if (g > r + 15 && g > b + 15) {
              sr += r;
              sg += g;
              sb += b;
              count++;
            }
          } else {
            if (r > 180 && g > 180 && b > 180) {
              sr += r;
              sg += g;
              sb += b;
              count++;
            }
          }
        }
      }
    }

    if (count > 0) {
      return [Math.round(sr / count), Math.round(sg / count), Math.round(sb / count)];
    }
    return mode === "green" ? [0, 220, 0] : [255, 255, 255];
  }

  async function runCutout(srcDataUrl, mode, tolerance, enabled) {
    const img = await loadImage(srcDataUrl);
    const maxDim = 900;
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (w > maxDim || h > maxDim) {
      const scale = maxDim / Math.max(w, h);
      w = Math.max(1, Math.round(w * scale));
      h = Math.max(1, Math.round(h * scale));
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);

    if (!enabled) {
      return canvas.toDataURL("image/png");
    }

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const bgRef = sampleCornerColor(data, w, h, mode);
    const total = w * h;
    const visited = new Uint8Array(total);
    const isBg = new Uint8Array(total);
    const queue = new Int32Array(total);
    let qHead = 0;
    let qTail = 0;

    const maxDistWhite = 14 + tolerance * 2.1;
    const maxSatWhite = 30 + tolerance * 0.7;
    const minLumWhite = 185 - tolerance * 0.9;

    const minGreenDiff = Math.max(12, 68 - tolerance * 0.68);
    const maxDistGreen = 18 + tolerance * 2.2;
    const innerGreenDiff = Math.max(28, 82 - tolerance * 0.65);

    function matchBg(idx, allowLooseGreen) {
      const i = idx * 4;
      if (data[i + 3] < 20) return true;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      if (mode === "green") {
        const gDiff = g - Math.max(r, b);
        if (allowLooseGreen) {
          if (gDiff >= minGreenDiff) return true;
          return colorDist(r, g, b, bgRef[0], bgRef[1], bgRef[2]) <= maxDistGreen;
        }
        return gDiff >= innerGreenDiff && g > 100;
      }

      const dCorner = colorDist(r, g, b, bgRef[0], bgRef[1], bgRef[2]);
      const dPure = colorDist(r, g, b, 255, 255, 255);
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      return (
        (dCorner <= maxDistWhite || dPure <= maxDistWhite * 0.9) &&
        sat <= maxSatWhite &&
        lum >= minLumWhite
      );
    }

    function pushIfBg(x, y) {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const idx = y * w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      if (matchBg(idx, true)) {
        isBg[idx] = 1;
        queue[qTail++] = idx;
      }
    }

    // Borders se flood-fill (andar ke safed kapde/aankhein surakshit rahein)
    for (let x = 0; x < w; x++) {
      pushIfBg(x, 0);
      pushIfBg(x, h - 1);
    }
    for (let y = 1; y < h - 1; y++) {
      pushIfBg(0, y);
      pushIfBg(w - 1, y);
    }

    while (qHead < qTail) {
      const idx = queue[qHead++];
      const x = idx % w;
      const y = (idx - x) / w;
      pushIfBg(x - 1, y);
      pushIfBg(x + 1, y);
      pushIfBg(x, y - 1);
      pushIfBg(x, y + 1);
    }

    // Green screen mode mein baahon/pairon ke beech ke band hare hisse bhi saaf karein
    if (mode === "green") {
      for (let idx = 0; idx < total; idx++) {
        if (!isBg[idx] && matchBg(idx, false)) {
          isBg[idx] = 1;
        }
      }
    }

    // Soft feather + green despill (kinaron par bura halo hatane ke liye)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const i = idx * 4;
        if (isBg[idx]) {
          data[i + 3] = 0;
          continue;
        }

        const nearBg =
          (x > 0 && isBg[idx - 1]) ||
          (x < w - 1 && isBg[idx + 1]) ||
          (y > 0 && isBg[idx - w]) ||
          (y < h - 1 && isBg[idx + w]);

        if (!nearBg) continue;

        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        if (mode === "green") {
          const gDiff = g - Math.max(r, b);
          if (gDiff > 8) {
            data[i + 1] = Math.min(g, Math.round(Math.max(r, b) * 1.04 + 4));
            if (gDiff > 16) {
              const factor = Math.max(0.15, 1 - gDiff / 95);
              data[i + 3] = Math.round(data[i + 3] * factor);
            }
          }
        } else {
          const d = colorDist(r, g, b, bgRef[0], bgRef[1], bgRef[2]);
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          if (d < maxDistWhite * 1.45 && sat < 45) {
            const ratio = Math.min(1, d / (maxDistWhite * 1.45));
            data[i + 3] = Math.round(data[i + 3] * ratio * 0.85);
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);

    // Extra khaali transparent margin ko auto-trim karein
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = data[(y * w + x) * 4 + 3];
        if (a > 20) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX >= minX && maxY >= minY) {
      const pad = 12;
      const sx = Math.max(0, minX - pad);
      const sy = Math.max(0, minY - pad);
      const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
      const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);
      const out = document.createElement("canvas");
      out.width = sw;
      out.height = sh;
      out.getContext("2d").drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      return out.toDataURL("image/png");
    }

    return canvas.toDataURL("image/png");
  }

  async function refreshCharCutout() {
    if (!rawCharDataUrl) return;
    const mode = el("charBgKey").value;
    const tol = Number(el("charTolerance").value || 34);
    const on = el("charCutoutOn").checked;
    el("tolVal").textContent = String(tol);
    try {
      const result = await runCutout(rawCharDataUrl, mode, tol, on);
      setCharPreview(result);
    } catch (e) {
      core.toast(`Cutout error: ${e.message}`);
    }
  }

  function scheduleCutoutRefresh() {
    clearTimeout(cutoutTimer);
    cutoutTimer = setTimeout(refreshCharCutout, 90);
  }

  function buildBgPrompt(userPrompt, ratio) {
    const style = core.getStyle();
    const frameHint =
      ratio === "16:9"
        ? "wide horizontal 16:9 panoramic scrolling background scene, spacious depth layers, empty environment, no humans, no animals"
        : "vertical 9:16 portrait background composition, strong atmospheric depth layers, empty environment, no humans, no animals";
    return `${userPrompt}. ${style.bgPrompt}. ${frameHint}.`;
  }

  function buildCharPrompt(userPrompt, type, bgKey) {
    const style = core.getStyle();
    const subjectHint =
      type === "prop"
        ? "single isolated object or prop, centered with generous margin"
        : "single isolated character, full body visible head to toe with generous margin, expressive clear pose";
    const bgHint =
      bgKey === "green"
        ? "solid flat pure bright chroma green #00FF00 background only, no floor shadow, no scenery, no border"
        : "solid flat pure white #FFFFFF background only, no floor shadow, no scenery, no border";
    return `${userPrompt}. ${style.charPrompt}. ${subjectHint}. ${bgHint}.`;
  }

  async function generateBg() {
    const prompt = el("bgPrompt").value.trim();
    if (!prompt) {
      core.toast("पहले बैकग्राउंड का वर्णन (Prompt) लिखें।");
      el("bgPrompt").focus();
      return;
    }
    const ratio = el("bgRatio").value || "9:16";
    const dim = BG_DIMS[ratio] || BG_DIMS["9:16"];
    const btn = el("btnGenBg");
    btn.disabled = true;
    btn.textContent = "⏳ बन रहा है...";

    try {
      const fullPrompt = buildBgPrompt(prompt, ratio);
      const res = await core.workerJson("/ai/image", {
        method: "POST",
        body: JSON.stringify({
          prompt: fullPrompt,
          model: core.state.settings.cfModel,
          width: dim.aiW,
          height: dim.aiH,
          steps: 6,
        }),
      });
      const cropped = await fitCropToRatio(res.imageDataUrl, ratio);
      setBgPreview(cropped);
      core.toast("बैकग्राउंड तैयार है! पसंद आए तो GitHub में सेव करें।");
    } catch (e) {
      core.toast(`BG AI Error: ${e.message}`, 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = "✨ AI से बैकग्राउंड बनाओ";
    }
  }

  async function generateChar() {
    const prompt = el("charPrompt").value.trim();
    if (!prompt) {
      core.toast("पहले कैरेक्टर / प्रॉप का वर्णन (Prompt) लिखें।");
      el("charPrompt").focus();
      return;
    }
    const type = el("charType").value || "character";
    const ratio = el("charRatio").value || "1:1";
    const bgKey = el("charBgKey").value || "white";
    const dim = CHAR_DIMS[ratio] || CHAR_DIMS["1:1"];
    const btn = el("btnGenChar");
    btn.disabled = true;
    btn.textContent = "⏳ बन रहा है...";

    try {
      const fullPrompt = buildCharPrompt(prompt, type, bgKey);
      const res = await core.workerJson("/ai/image", {
        method: "POST",
        body: JSON.stringify({
          prompt: fullPrompt,
          model: core.state.settings.cfModel,
          width: dim.aiW,
          height: dim.aiH,
          steps: 6,
        }),
      });
      rawCharDataUrl = res.imageDataUrl;
      await refreshCharCutout();
      core.toast("कटआउट तैयार है! ज़रूरत हो तो Tolerance स्लाइडर घुमाएँ।");
    } catch (e) {
      core.toast(`Char AI Error: ${e.message}`, 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = "✨ AI से कैरेक्टर बनाओ";
    }
  }

  async function saveBg() {
    if (!currentBgDataUrl) return;
    const name = el("bgName").value.trim();
    if (!name) {
      core.toast("सेव करने से पहले बैकग्राउंड का नाम लिखें।");
      el("bgName").focus();
      return;
    }
    const btn = el("btnSaveBg");
    btn.disabled = true;
    btn.textContent = "⏳ सेव हो रहा है...";
    try {
      const res = await core.workerJson("/library/save", {
        method: "POST",
        body: JSON.stringify({
          type: "background",
          name,
          ratio: el("bgRatio").value || "9:16",
          style: core.state.settings.styleLock,
          tags: parseTags(el("bgTags").value),
          prompt: el("bgPrompt").value.trim(),
          imageDataUrl: currentBgDataUrl,
        }),
      });
      if (res.catalog && Array.isArray(res.catalog.items)) {
        core.state.catalog = res.catalog.items;
      }
      if (res.item && res.item.id) {
        core.state.imgCache.delete(res.item.id);
      }
      renderGalleries();
      if (window.SceneStudio) {
        window.SceneStudio.renderDemandLists();
        window.SceneStudio.refreshAllSelectors();
      }
      core.toast(`✓ "${name}" GitHub बैकग्राउंड गैलरी में सेव हो गया!`);
    } catch (e) {
      core.toast(`Save Error: ${e.message}`, 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = "💾 GitHub बैकग्राउंड गैलरी में सेव";
    }
  }

  async function saveChar() {
    if (!processedCharDataUrl) return;
    const name = el("charName").value.trim();
    if (!name) {
      core.toast("सेव करने से पहले कैरेक्टर / प्रॉप का नाम लिखें।");
      el("charName").focus();
      return;
    }
    const btn = el("btnSaveChar");
    btn.disabled = true;
    btn.textContent = "⏳ सेव हो रहा है...";
    try {
      const res = await core.workerJson("/library/save", {
        method: "POST",
        body: JSON.stringify({
          type: el("charType").value === "prop" ? "prop" : "character",
          name,
          ratio: el("charRatio").value || "1:1",
          style: core.state.settings.styleLock,
          tags: parseTags(el("charTags").value),
          prompt: el("charPrompt").value.trim(),
          imageDataUrl: processedCharDataUrl,
        }),
      });
      if (res.catalog && Array.isArray(res.catalog.items)) {
        core.state.catalog = res.catalog.items;
      }
      if (res.item && res.item.id) {
        core.state.imgCache.delete(res.item.id);
      }
      renderGalleries();
      if (window.SceneStudio) {
        window.SceneStudio.renderDemandLists();
        window.SceneStudio.refreshAllSelectors();
      }
      core.toast(`✓ "${name}" GitHub कैरेक्टर गैलरी में सेव हो गया!`);
    } catch (e) {
      core.toast(`Save Error: ${e.message}`, 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = "💾 GitHub कैरेक्टर गैलरी में सेव";
    }
  }

  async function deleteAsset(item) {
    if (!item || !item.id) return;
    if (!confirm(`"${item.name}" को GitHub गैलरी से हटाएँ?`)) return;
    try {
      const res = await core.workerJson("/library/delete", {
        method: "POST",
        body: JSON.stringify({ id: item.id }),
      });
      if (core.state.blobUrlCache.has(item.path)) {
        try {
          URL.revokeObjectURL(core.state.blobUrlCache.get(item.path));
        } catch {}
        core.state.blobUrlCache.delete(item.path);
      }
      core.state.imgCache.delete(item.id);
      if (res.catalog && Array.isArray(res.catalog.items)) {
        core.state.catalog = res.catalog.items;
      } else {
        core.state.catalog = core.state.catalog.filter((x) => x.id !== item.id);
      }
      renderGalleries();
      if (window.SceneStudio) {
        window.SceneStudio.renderDemandLists();
        window.SceneStudio.refreshAllSelectors();
      }
      core.toast(`"${item.name}" हटाया गया।`);
    } catch (e) {
      core.toast(`Delete Error: ${e.message}`, 4500);
    }
  }

  function renderGalleryGrid(container, items, isBg) {
    if (!container) return;
    if (!items.length) {
      container.innerHTML =
        '<div class="hint" style="grid-column:1/-1;">अभी कोई आइटम सेव नहीं है। पहले बाएँ से बनाएँ या अपलोड करके सेव करें।</div>';
      return;
    }

    container.innerHTML = items
      .map((item) => {
        const tagsText = Array.isArray(item.tags) && item.tags.length ? item.tags.join(", ") : item.ratio || "";
        const typeLabel = item.type === "prop" ? "Prop" : item.type === "background" ? item.ratio || "BG" : "Char";
        return `
          <div class="asset-tile" data-id="${esc(item.id)}">
            <div class="asset-thumb ${isBg ? "bg-ratio" : "checker contain"}">
              <img data-path="${esc(item.path)}" alt="${esc(item.name)}" />
            </div>
            <div class="asset-meta">
              <div class="asset-name" title="${esc(item.name)}">${esc(item.name)}</div>
              <div class="asset-tag">${esc(typeLabel)} · ${esc(tagsText)}</div>
              <div class="row-tight" style="margin-top:4px; justify-content:space-between;">
                <button class="btn btn-sm" data-action="use" data-id="${esc(item.id)}" style="padding:4px 7px; font-size:11px;">प्रीव्यू</button>
                <button class="btn btn-danger btn-sm" data-action="del" data-id="${esc(item.id)}" style="padding:4px 7px; font-size:11px;">🗑️</button>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    container.querySelectorAll("img[data-path]").forEach(async (imgEl) => {
      const path = imgEl.getAttribute("data-path");
      try {
        imgEl.src = await core.fetchLibraryBlobUrl(path);
      } catch {
        imgEl.alt = "लोड़ नहीं हुआ";
      }
    });

    container.querySelectorAll("button[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-id");
        const act = btn.getAttribute("data-action");
        const item = core.state.catalog.find((x) => x.id === id);
        if (!item) return;
        if (act === "del") {
          deleteAsset(item);
        } else if (act === "use") {
          const active = core.state.scenes[core.state.activeSceneIdx];
          if (active) {
            if (isBg) active.bgRef = item.id;
            else active.char1Ref = item.id;
          }
          core.switchTab("preview");
          core.toast(`"${item.name}" सीन प्रीव्यू में भेज दिया गया।`);
        }
      });
    });
  }

  function renderGalleries() {
    const list = Array.isArray(core.state.catalog) ? core.state.catalog : [];
    const bgs = list.filter((x) => x.type === "background");
    const chars = list.filter((x) => x.type !== "background");
    renderGalleryGrid(el("bgGallery"), bgs, true);
    renderGalleryGrid(el("charGallery"), chars, false);
  }

  function prefillBg(item) {
    if (!item) return;
    el("bgName").value = item.name || "";
    if (item.ratio && BG_DIMS[item.ratio]) el("bgRatio").value = item.ratio;
    el("bgTags").value = Array.isArray(item.tags) ? item.tags.join(", ") : item.tags || "";
    el("bgPrompt").value = item.prompt || "";
    core.switchTab("backgrounds");
    core.toast(`"${item.name}" के लिए बैकग्राउंड फॉर्म भर दिया गया।`);
  }

  function prefillChar(item) {
    if (!item) return;
    el("charName").value = item.name || "";
    el("charType").value = item.type === "prop" ? "prop" : "character";
    if (item.ratio && CHAR_DIMS[item.ratio]) el("charRatio").value = item.ratio;
    el("charTags").value = Array.isArray(item.tags) ? item.tags.join(", ") : item.tags || "";
    el("charPrompt").value = item.prompt || "";
    core.switchTab("characters");
    core.toast(`"${item.name}" के लिए कैरेक्टर फॉर्म भर दिया गया।`);
  }

  function initAssets() {
    el("btnGenBg").addEventListener("click", generateBg);
    el("btnSaveBg").addEventListener("click", saveBg);
    el("bgFileInput").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const raw = await readFileAsDataUrl(file);
        const cropped = await fitCropToRatio(raw, el("bgRatio").value || "9:16");
        setBgPreview(cropped);
        if (!el("bgName").value.trim()) {
          el("bgName").value = file.name.replace(/\.[^.]+$/, "");
        }
        core.toast("फ़ोन की इमेज बिना खिंचे सही साइज़ में सेट हो गई।");
      } catch (err) {
        core.toast(err.message);
      }
      e.target.value = "";
    });

    el("bgRatio").addEventListener("change", async () => {
      if (currentBgDataUrl) {
        try {
          setBgPreview(await fitCropToRatio(currentBgDataUrl, el("bgRatio").value || "9:16"));
        } catch {}
      }
    });

    el("btnGenChar").addEventListener("click", generateChar);
    el("btnSaveChar").addEventListener("click", saveChar);
    el("charFileInput").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        rawCharDataUrl = await readFileAsDataUrl(file);
        if (!el("charName").value.trim()) {
          el("charName").value = file.name.replace(/\.[^.]+$/, "");
        }
        await refreshCharCutout();
        core.toast("इमेज लोड हो गई — ज़रूरत हो तो Tolerance एडजस्ट करें।");
      } catch (err) {
        core.toast(err.message);
      }
      e.target.value = "";
    });

    el("charTolerance").addEventListener("input", () => {
      el("tolVal").textContent = String(el("charTolerance").value || 34);
      scheduleCutoutRefresh();
    });
    el("charCutoutOn").addEventListener("change", refreshCharCutout);
    el("charBgKey").addEventListener("change", refreshCharCutout);

    renderGalleries();
  }

  window.AssetsStudio = {
    renderGalleries,
    prefillBg,
    prefillChar,
  };

  document.addEventListener("DOMContentLoaded", initAssets);
})();
