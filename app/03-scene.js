(function () {
  const core = window.AppCore;

  const W = 720;
  const H = 1280;

  const DEMO_BGS = [
    { id: "demo:bg_snow_storm", label: "Demo: बर्फ़ीला तूफ़ान पहाड़ (Himalaya)" },
    { id: "demo:bg_snow_tunnel", label: "Demo: बर्फ़ की सुरंग / Split सीन" },
    { id: "demo:bg_base_camp", label: "Demo: सुनहरा बेस कैंप (Sunrise)" },
    { id: "demo:bg_kurukshetra_dusk", label: "Demo: कुरुक्षेत्र संध्या (Mythic)" },
    { id: "demo:bg_sacred_forest", label: "Demo: सुनहरा घना जंगल (Forest)" },
    { id: "demo:bg_sky_sanctuary", label: "Demo: दिव्य मंदिर शिखर (Sanctuary)" },
  ];

  const DEMO_CHARS = [
    { id: "demo:char_climber", label: "Demo: पर्वतारोही (Orange Jacket)" },
    { id: "demo:char_rescuer", label: "Demo: रेस्क्यू टीम (Cyan)" },
    { id: "demo:char_krishna", label: "Demo: श्री कृष्ण (Divine Aura)" },
    { id: "demo:char_barbarik", label: "Demo: वीर बर्बरीक (Bow & Arrows)" },
    { id: "demo:char_blue_horse", label: "Demo: नीला घोड़ा (Neela Ghoda)" },
    { id: "demo:char_three_arrows", label: "Demo: तीन दिव्य बाण (Prop)" },
  ];

  const PATTERNS = ["wide", "dialogue", "travel", "closeup", "split_vertical", "time_jump", "twist"];
  const CAMERAS = ["zoom_in", "zoom_out", "pan_lr", "tilt_down", "shake", "static"];
  const EFFECTS = ["none", "snow", "leaves", "dust_gold", "sun_rays", "torch_beam", "rain", "divine_glow"];
  const TRANSITIONS = ["fade", "cut", "flash", "slide"];

  let canvas = null;
  let ctx = null;
  let rafId = null;
  let playMode = "none"; // "none" | "all" | "scene"
  let sceneStartMs = 0;
  let currentLocalTime = 1.8;
  let lastPreviewKey = "";
  const pendingLoads = new Set();

  // Deterministic particle seeds so animation looks smooth and stable
  const particles = Array.from({ length: 85 }, (_, i) => ({
    x: ((i * 73.13) % 100) / 100,
    y: ((i * 41.77) % 100) / 100,
    s: 0.45 + ((i * 19.3) % 100) / 100,
    v: 0.65 + ((i * 29.9) % 100) / 100,
    phase: i * 1.37,
  }));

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

  function norm(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f]+/g, " ")
      .trim();
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function easeInOut(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  function roundRectPath(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }

  function findCatalogMatch(item, wantBg) {
    const list = Array.isArray(core.state.catalog) ? core.state.catalog : [];
    const targetName = norm(item && item.name);
    if (!targetName) return null;
    const pool = list.filter((c) => (wantBg ? c.type === "background" : c.type !== "background"));
    let found = pool.find((c) => norm(c.name) === targetName);
    if (found) return found;
    found = pool.find((c) => {
      const cn = norm(c.name);
      return cn && (cn.includes(targetName) || targetName.includes(cn));
    });
    return found || null;
  }

  function findCatalogIdByName(name, wantBg) {
    if (!name) return "";
    const m = findCatalogMatch({ name }, wantBg);
    return m ? m.id : "";
  }

  function ensureAssetLoaded(id) {
    if (!id || id.startsWith("demo:") || core.state.imgCache.has(id) || pendingLoads.has(id)) return;
    pendingLoads.add(id);
    core
      .getAssetImage(id)
      .then((img) => {
        pendingLoads.delete(id);
        if (img) renderFrame();
      })
      .catch(() => pendingLoads.delete(id));
  }

  // ---------------- PROCEDURAL CINEMATIC BACKGROUNDS ----------------

  function drawMountainLayer(c, points, color, yBase) {
    c.beginPath();
    c.moveTo(0, H);
    for (let i = 0; i < points.length; i++) {
      c.lineTo(points[i][0] * W, yBase + points[i][1]);
    }
    c.lineTo(W, H);
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }

  function drawDemoBg(c, id, t) {
    if (id === "demo:bg_snow_storm") {
      const sky = c.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#050b18");
      sky.addColorStop(0.42, "#0d2342");
      sky.addColorStop(0.76, "#1f456b");
      sky.addColorStop(1, "#0b1628");
      c.fillStyle = sky;
      c.fillRect(0, 0, W, H);

      // Moon halo
      const moonG = c.createRadialGradient(540, 250, 14, 540, 250, 260);
      moonG.addColorStop(0, "rgba(224,242,254,0.95)");
      moonG.addColorStop(0.22, "rgba(125,211,252,0.4)");
      moonG.addColorStop(1, "rgba(14,165,233,0)");
      c.fillStyle = moonG;
      c.fillRect(0, 0, W, 620);

      // Stars
      c.fillStyle = "rgba(226,232,240,0.65)";
      for (let i = 0; i < 38; i++) {
        const sx = ((i * 97) % 100) * 7.2;
        const sy = ((i * 53) % 40) * 11;
        const r = 1 + (i % 3) * 0.7;
        c.globalAlpha = 0.35 + 0.4 * Math.sin(t * 1.4 + i);
        c.beginPath();
        c.arc(sx, sy, r, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;

      drawMountainLayer(
        c,
        [[0, 60], [0.18, -95], [0.34, 10], [0.52, -165], [0.7, -30], [0.85, -120], [1, 40]],
        "#132c4c",
        650
      );
      // Snow caps highlight
      c.fillStyle = "rgba(186,230,253,0.22)";
      c.beginPath();
      c.moveTo(0.52 * W, 485);
      c.lineTo(0.45 * W, 560);
      c.lineTo(0.52 * W, 540);
      c.lineTo(0.58 * W, 575);
      c.closePath();
      c.fill();

      drawMountainLayer(
        c,
        [[0, 40], [0.22, -45], [0.44, 55], [0.68, -65], [0.9, 15], [1, -15]],
        "#0b1e36",
        790
      );

      // Mist band
      const mist = c.createLinearGradient(0, 740, 0, 1020);
      mist.addColorStop(0, "rgba(148,197,238,0)");
      mist.addColorStop(0.55, "rgba(186,230,253,0.18)");
      mist.addColorStop(1, "rgba(7,15,28,0.88)");
      c.fillStyle = mist;
      c.fillRect(0, 740, W, 540);

      drawMountainLayer(
        c,
        [[0, 0], [0.28, -32], [0.62, 18], [0.88, -28], [1, 8]],
        "#071222",
        975
      );
      return;
    }

    if (id === "demo:bg_snow_tunnel") {
      const top = c.createLinearGradient(0, 0, 0, H * 0.5);
      top.addColorStop(0, "#0b1e3b");
      top.addColorStop(1, "#3b82a6");
      c.fillStyle = top;
      c.fillRect(0, 0, W, H * 0.5);

      drawMountainLayer(
        c,
        [[0, 20], [0.25, -70], [0.5, 10], [0.78, -95], [1, 20]],
        "#163759",
        470
      );

      const under = c.createLinearGradient(0, H * 0.46, 0, H);
      under.addColorStop(0, "#102133");
      under.addColorStop(0.35, "#07101c");
      under.addColorStop(1, "#03060d");
      c.fillStyle = under;
      c.fillRect(0, H * 0.46, W, H * 0.54);

      // Ice strata walls
      c.fillStyle = "rgba(56,189,248,0.09)";
      c.beginPath();
      c.moveTo(0, H * 0.48);
      c.lineTo(190, 760);
      c.lineTo(120, 1040);
      c.lineTo(0, H);
      c.closePath();
      c.fill();
      c.beginPath();
      c.moveTo(W, H * 0.48);
      c.lineTo(525, 730);
      c.lineTo(590, 1030);
      c.lineTo(W, H);
      c.closePath();
      c.fill();

      // Warm cavern beacon glow
      const glow = c.createRadialGradient(360, 880, 18, 360, 880, 260);
      glow.addColorStop(0, "rgba(251,191,36,0.34)");
      glow.addColorStop(0.55, "rgba(56,189,248,0.12)");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = glow;
      c.fillRect(0, 560, W, 620);
      return;
    }

    if (id === "demo:bg_base_camp") {
      const sky = c.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#0b1a36");
      sky.addColorStop(0.45, "#2b5282");
      sky.addColorStop(0.7, "#f59e0b");
      sky.addColorStop(0.84, "#fde68a");
      sky.addColorStop(1, "#0f172a");
      c.fillStyle = sky;
      c.fillRect(0, 0, W, H);

      const sun = c.createRadialGradient(360, 720, 20, 360, 720, 320);
      sun.addColorStop(0, "rgba(255,247,214,0.95)");
      sun.addColorStop(0.35, "rgba(251,191,36,0.5)");
      sun.addColorStop(1, "rgba(251,146,60,0)");
      c.fillStyle = sun;
      c.fillRect(0, 360, W, 600);

      drawMountainLayer(
        c,
        [[0, 20], [0.2, -135], [0.42, -30], [0.64, -180], [0.86, -40], [1, 15]],
        "#1e3a5f",
        720
      );
      drawMountainLayer(
        c,
        [[0, 20], [0.3, -25], [0.65, 25], [1, -15]],
        "#17253b",
        930
      );

      // Glowing expedition tent silhouettes
      const drawTent = (tx, ty, tw, th, col) => {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(tx - tw / 2, ty);
        c.lineTo(tx, ty - th);
        c.lineTo(tx + tw / 2, ty);
        c.closePath();
        c.fill();
        c.fillStyle = "rgba(254,240,138,0.65)";
        c.beginPath();
        c.moveTo(tx - tw * 0.14, ty);
        c.lineTo(tx, ty - th * 0.55);
        c.lineTo(tx + tw * 0.14, ty);
        c.closePath();
        c.fill();
      };
      drawTent(170, 995, 130, 82, "#ea580c");
      drawTent(545, 992, 118, 74, "#f59e0b");

      // Prayer flags line
      c.strokeStyle = "rgba(241,245,249,0.5)";
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(170, 912);
      c.quadraticCurveTo(360, 945 + Math.sin(t * 2.2) * 5, 545, 918);
      c.stroke();
      const flagCols = ["#38bdf8", "#f8fafc", "#ef4444", "#22c55e", "#facc15"];
      for (let i = 0; i < 10; i++) {
        const fx = 205 + i * 32;
        const fy = 928 + Math.sin((i / 9) * Math.PI) * 14 + Math.sin(t * 3 + i) * 3;
        c.fillStyle = flagCols[i % flagCols.length];
        c.fillRect(fx, fy, 14, 18);
      }
      return;
    }

    if (id === "demo:bg_kurukshetra_dusk") {
      const sky = c.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#1d0b1a");
      sky.addColorStop(0.32, "#581c2e");
      sky.addColorStop(0.62, "#b45309");
      sky.addColorStop(0.78, "#fbbf24");
      sky.addColorStop(1, "#1c1210");
      c.fillStyle = sky;
      c.fillRect(0, 0, W, H);

      const sun = c.createRadialGradient(360, 680, 28, 360, 680, 270);
      sun.addColorStop(0, "#fef3c7");
      sun.addColorStop(0.4, "rgba(245,158,11,0.75)");
      sun.addColorStop(1, "rgba(180,83,9,0)");
      c.fillStyle = sun;
      c.fillRect(0, 350, W, 620);

      drawMountainLayer(
        c,
        [[0, 20], [0.22, -45], [0.46, 5], [0.72, -62], [1, 18]],
        "#3c1518",
        815
      );
      drawMountainLayer(
        c,
        [[0, 0], [0.35, 18], [0.75, -14], [1, 6]],
        "#1f0d0f",
        975
      );

      // Distant fluttering war banners
      const banners = [110, 175, 555, 620];
      c.strokeStyle = "#160809";
      c.lineWidth = 4;
      banners.forEach((bx, idx) => {
        const by = 890 - (idx % 2) * 28;
        c.beginPath();
        c.moveTo(bx, 1020);
        c.lineTo(bx, by);
        c.stroke();
        c.fillStyle = idx % 2 === 0 ? "#dc2626" : "#f59e0b";
        c.beginPath();
        c.moveTo(bx, by);
        c.lineTo(bx + 44, by + 10 + Math.sin(t * 3 + idx) * 6);
        c.lineTo(bx, by + 32);
        c.closePath();
        c.fill();
      });
      return;
    }

    if (id === "demo:bg_sacred_forest") {
      const sky = c.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#052e2b");
      sky.addColorStop(0.45, "#0f5145");
      sky.addColorStop(0.76, "#2c7a5f");
      sky.addColorStop(1, "#081c18");
      c.fillStyle = sky;
      c.fillRect(0, 0, W, H);

      // Warm god-ray center glow
      const glow = c.createRadialGradient(360, 420, 30, 360, 420, 420);
      glow.addColorStop(0, "rgba(254,240,138,0.45)");
      glow.addColorStop(0.5, "rgba(16,185,129,0.12)");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = glow;
      c.fillRect(0, 0, W, H);

      // Ancient tree trunks
      const trunks = [
        [60, 74, "#061b17"],
        [170, 36, "#0a2a24"],
        [540, 40, "#0a2a24"],
        [650, 82, "#061b17"],
      ];
      trunks.forEach(([tx, tw, col]) => {
        c.fillStyle = col;
        c.fillRect(tx - tw / 2, 0, tw, 1020);
        c.beginPath();
        c.arc(tx, 190, tw * 2.5, 0, Math.PI * 2);
        c.fill();
      });

      // Canopy arch
      c.fillStyle = "#041612";
      c.beginPath();
      c.arc(210, 40, 230, 0, Math.PI * 2);
      c.arc(510, 20, 240, 0, Math.PI * 2);
      c.fill();

      // Glowing forest floor path
      c.fillStyle = "#071f1a";
      c.fillRect(0, 960, W, 320);
      const path = c.createLinearGradient(0, 955, 0, H);
      path.addColorStop(0, "rgba(251,191,36,0.28)");
      path.addColorStop(1, "rgba(120,53,15,0.22)");
      c.fillStyle = path;
      c.beginPath();
      c.moveTo(310, 955);
      c.lineTo(410, 955);
      c.lineTo(540, H);
      c.lineTo(180, H);
      c.closePath();
      c.fill();
      return;
    }

    // demo:bg_sky_sanctuary
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#0f172a");
    sky.addColorStop(0.4, "#312e81");
    sky.addColorStop(0.75, "#d97706");
    sky.addColorStop(1, "#1e1b4b");
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);

    const aura = c.createRadialGradient(360, 560, 25, 360, 560, 340);
    aura.addColorStop(0, "rgba(254,243,199,0.85)");
    aura.addColorStop(0.4, "rgba(245,158,11,0.35)");
    aura.addColorStop(1, "rgba(99,102,241,0)");
    c.fillStyle = aura;
    c.fillRect(0, 180, W, 760);

    // Temple shikhara silhouette
    c.fillStyle = "#181430";
    c.beginPath();
    c.moveTo(220, 960);
    c.lineTo(295, 580);
    c.lineTo(360, 445);
    c.lineTo(425, 580);
    c.lineTo(500, 960);
    c.closePath();
    c.fill();
    c.fillStyle = "#f59e0b";
    c.beginPath();
    c.arc(360, 435, 11, 0, Math.PI * 2);
    c.fill();
    c.fillRect(0, 955, W, 325);
  }

  // ---------------- PROCEDURAL VECTOR CHARACTERS ----------------

  function drawShadow(c, x, y, rx, ry) {
    c.save();
    c.fillStyle = "rgba(0,0,0,0.42)";
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawDemoChar(c, id, cx, footY, scale, t, isWalking) {
    const bob = isWalking ? Math.abs(Math.sin(t * 7)) * 12 : Math.sin(t * 2.4) * 5;
    const sway = isWalking ? Math.sin(t * 7) * 0.045 : Math.sin(t * 1.8) * 0.014;

    c.save();
    drawShadow(c, cx, footY + 6, 78 * scale, 18 * scale);
    c.translate(cx, footY - bob);
    c.rotate(sway);
    c.scale(scale, scale);

    if (id === "demo:char_climber" || id === "demo:char_rescuer") {
      const jacket = id === "demo:char_rescuer" ? "#0ea5e9" : "#f97316";
      const accent = id === "demo:char_rescuer" ? "#e0f2fe" : "#fef08a";
      const pants = "#0f172a";

      // Backpack
      roundRectPath(c, -66, -255, 44, 115, 16);
      c.fillStyle = "#1e293b";
      c.fill();
      c.strokeStyle = "rgba(255,255,255,0.22)";
      c.lineWidth = 3;
      c.stroke();

      // Legs
      const step = isWalking ? Math.sin(t * 7) * 16 : 0;
      c.fillStyle = pants;
      roundRectPath(c, -38 - step * 0.5, -125, 30, 122, 12);
      c.fill();
      roundRectPath(c, 8 + step * 0.5, -125, 30, 122, 12);
      c.fill();
      // Boots
      roundRectPath(c, -44 - step * 0.5, -18, 42, 22, 8);
      c.fillStyle = "#334155";
      c.fill();
      roundRectPath(c, 2 + step * 0.5, -18, 42, 22, 8);
      c.fill();

      // Torso jacket
      roundRectPath(c, -48, -262, 96, 150, 28);
      c.fillStyle = jacket;
      c.fill();
      // High-vis stripe
      c.fillStyle = accent;
      c.fillRect(-44, -185, 88, 12);
      c.fillRect(-42, -212, 84, 8);

      // Arms
      roundRectPath(c, -70, -245, 28, 108, 13);
      c.fillStyle = jacket;
      c.fill();
      roundRectPath(c, 42, -245, 28, 108, 13);
      c.fill();

      // Helmet & visor
      c.beginPath();
      c.arc(0, -308, 46, 0, Math.PI * 2);
      c.fillStyle = "#f8fafc";
      c.fill();
      roundRectPath(c, -28, -322, 60, 28, 12);
      c.fillStyle = "#0b192c";
      c.fill();

      // Headlamp glow
      const lamp = c.createRadialGradient(26, -338, 3, 26, -338, 48);
      lamp.addColorStop(0, "#fef08a");
      lamp.addColorStop(1, "rgba(254,240,138,0)");
      c.fillStyle = lamp;
      c.beginPath();
      c.arc(26, -338, 48, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#fef9c3";
      c.beginPath();
      c.arc(26, -338, 8, 0, Math.PI * 2);
      c.fill();
    } else if (id === "demo:char_krishna") {
      // Divine halo
      const halo = c.createRadialGradient(0, -310, 18, 0, -310, 120);
      halo.addColorStop(0, "rgba(254,240,138,0.85)");
      halo.addColorStop(0.55, "rgba(245,158,11,0.28)");
      halo.addColorStop(1, "rgba(245,158,11,0)");
      c.fillStyle = halo;
      c.beginPath();
      c.arc(0, -310, 120, 0, Math.PI * 2);
      c.fill();

      // Flowing golden dhoti
      c.fillStyle = "#f59e0b";
      c.beginPath();
      c.moveTo(-48, -148);
      c.lineTo(-68, 0);
      c.lineTo(68, 0);
      c.lineTo(48, -148);
      c.closePath();
      c.fill();
      // Trim
      c.strokeStyle = "#fde68a";
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(-64, -10);
      c.lineTo(64, -10);
      c.stroke();

      // Torso (divine sky-blue)
      roundRectPath(c, -46, -264, 92, 128, 28);
      c.fillStyle = "#0284c7";
      c.fill();

      // Golden sash
      c.strokeStyle = "#fbbf24";
      c.lineWidth = 14;
      c.beginPath();
      c.moveTo(-46, -248);
      c.quadraticCurveTo(0, -190, 52, -138);
      c.stroke();

      // Raised blessing hand
      c.fillStyle = "#0284c7";
      roundRectPath(c, 42, -262, 26, 98, 12);
      c.fill();
      roundRectPath(c, -68, -248, 26, 98, 12);
      c.fill();

      // Head
      c.fillStyle = "#0369a1";
      c.beginPath();
      c.arc(0, -308, 42, 0, Math.PI * 2);
      c.fill();

      // Crown (Mukut) + Peacock feather
      c.fillStyle = "#fbbf24";
      c.beginPath();
      c.moveTo(-36, -334);
      c.lineTo(-22, -384);
      c.lineTo(0, -398);
      c.lineTo(22, -384);
      c.lineTo(36, -334);
      c.closePath();
      c.fill();
      c.fillStyle = "#10b981";
      c.beginPath();
      c.ellipse(18, -412, 16, 26, 0.35, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#1d4ed8";
      c.beginPath();
      c.ellipse(18, -412, 8, 14, 0.35, 0, Math.PI * 2);
      c.fill();
    } else if (id === "demo:char_barbarik") {
      // Fluttering crimson cape
      c.fillStyle = "#991b1b";
      c.beginPath();
      c.moveTo(-42, -252);
      c.lineTo(-104 - Math.sin(t * 2.8) * 14, -18);
      c.lineTo(50, -30);
      c.lineTo(42, -252);
      c.closePath();
      c.fill();

      // Quiver + 3 radiant golden arrows on back
      c.fillStyle = "#78350f";
      roundRectPath(c, -64, -278, 30, 120, 8);
      c.fill();
      [-58, -48, -38].forEach((ax) => {
        c.strokeStyle = "#fde047";
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(ax, -275);
        c.lineTo(ax - 12, -352);
        c.stroke();
        c.fillStyle = "#fef9c3";
        c.beginPath();
        c.arc(ax - 12, -352, 6, 0, Math.PI * 2);
        c.fill();
      });

      // Legs armor
      c.fillStyle = "#1e293b";
      roundRectPath(c, -36, -124, 30, 122, 10);
      c.fill();
      roundRectPath(c, 8, -124, 30, 122, 10);
      c.fill();

      // Chest armor
      roundRectPath(c, -48, -264, 96, 150, 26);
      c.fillStyle = "#b45309";
      c.fill();
      c.strokeStyle = "#fde68a";
      c.lineWidth = 4;
      c.stroke();

      // Head + royal helm
      c.fillStyle = "#d97706";
      c.beginPath();
      c.arc(0, -310, 42, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#fbbf24";
      c.beginPath();
      c.moveTo(-40, -330);
      c.lineTo(-26, -382);
      c.lineTo(0, -396);
      c.lineTo(26, -382);
      c.lineTo(40, -330);
      c.closePath();
      c.fill();

      // Grand curved bow
      c.strokeStyle = "#fde68a";
      c.lineWidth = 10;
      c.beginPath();
      c.arc(54, -195, 132, -Math.PI * 0.42, Math.PI * 0.42);
      c.stroke();
      c.strokeStyle = "rgba(255,255,255,0.75)";
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(86, -322);
      c.lineTo(86, -68);
      c.stroke();
    } else if (id === "demo:char_blue_horse") {
      // Stylized regal blue horse silhouette
      c.fillStyle = "#1d4ed8";
      // Body
      roundRectPath(c, -110, -210, 200, 92, 42);
      c.fill();
      // Neck & head
      c.beginPath();
      c.moveTo(45, -185);
      c.lineTo(98, -325);
      c.lineTo(158, -292);
      c.lineTo(142, -256);
      c.lineTo(100, -264);
      c.lineTo(86, -152);
      c.closePath();
      c.fill();
      // Flowing tail
      c.fillStyle = "#0f172a";
      c.beginPath();
      c.moveTo(-104, -192);
      c.quadraticCurveTo(-162, -162 + Math.sin(t * 3) * 10, -148, -60);
      c.lineTo(-118, -118);
      c.closePath();
      c.fill();
      // Legs
      c.fillStyle = "#1e3a8a";
      [-86, -42, 34, 68].forEach((lx, i) => {
        const swing = isWalking ? Math.sin(t * 7 + i * 1.5) * 12 : 0;
        roundRectPath(c, lx + swing, -128, 22, 126, 8);
        c.fill();
      });
      // Golden bridle
      c.fillStyle = "#f59e0b";
      c.fillRect(-36, -210, 74, 34);
    } else if (id === "demo:char_three_arrows") {
      const aura = c.createRadialGradient(0, -190, 12, 0, -190, 170);
      aura.addColorStop(0, "rgba(254,240,138,0.85)");
      aura.addColorStop(0.55, "rgba(245,158,11,0.28)");
      aura.addColorStop(1, "rgba(245,158,11,0)");
      c.fillStyle = aura;
      c.beginPath();
      c.arc(0, -190, 170, 0, Math.PI * 2);
      c.fill();

      [-58, 0, 58].forEach((ox, idx) => {
        c.save();
        c.translate(ox, -190 + Math.sin(t * 3 + idx) * 10);
        c.rotate((idx - 1) * 0.16);
        c.strokeStyle = "#fde047";
        c.lineWidth = 10;
        c.beginPath();
        c.moveTo(0, 130);
        c.lineTo(0, -130);
        c.stroke();
        c.fillStyle = "#fef9c3";
        c.beginPath();
        c.moveTo(0, -162);
        c.lineTo(-22, -112);
        c.lineTo(22, -112);
        c.closePath();
        c.fill();
        c.fillStyle = "#dc2626";
        c.beginPath();
        c.moveTo(0, 130);
        c.lineTo(-24, 154);
        c.lineTo(0, 102);
        c.lineTo(24, 154);
        c.closePath();
        c.fill();
        c.restore();
      });
    }

    c.restore();
  }

  function drawCharacterAny(c, refId, cx, footY, targetH, t, isWalking) {
    if (!refId) return;
    if (refId.startsWith("demo:")) {
      drawDemoChar(c, refId, cx, footY, targetH / 380, t, isWalking);
      return;
    }
    ensureAssetLoaded(refId);
    const img = core.state.imgCache.get(refId);
    if (!img) return;
    const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
    const drawH = targetH;
    const drawW = drawH * aspect;
    const bob = isWalking ? Math.abs(Math.sin(t * 7)) * 12 : Math.sin(t * 2.3) * 4;
    const sway = isWalking ? Math.sin(t * 7) * 0.04 : 0;

    c.save();
    drawShadow(c, cx, footY + 6, Math.min(130, drawW * 0.36), 16);
    c.translate(cx, footY - bob);
    c.rotate(sway);
    c.drawImage(img, -drawW / 2, -drawH, drawW, drawH);
    c.restore();
  }

  function drawBgAny(c, refId, t, travelScroll) {
    if (!refId || refId.startsWith("demo:")) {
      drawDemoBg(c, refId || "demo:bg_snow_storm", t);
      return;
    }
    ensureAssetLoaded(refId);
    const img = core.state.imgCache.get(refId);
    if (!img) {
      drawDemoBg(c, "demo:bg_snow_storm", t);
      return;
    }

    const srcAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
    const dstAspect = W / H;
    let sx = 0;
    let sy = 0;
    let sw = img.naturalWidth;
    let sh = img.naturalHeight;

    if (srcAspect > dstAspect) {
      sw = img.naturalHeight * dstAspect;
      const maxPan = Math.max(0, img.naturalWidth - sw);
      if (travelScroll && maxPan > 4) {
        const pingPong = 0.5 + 0.5 * Math.sin(t * 0.55 - Math.PI / 2);
        sx = maxPan * pingPong;
      } else {
        sx = maxPan / 2;
      }
    } else {
      sh = img.naturalWidth / dstAspect;
      sy = (img.naturalHeight - sh) / 2;
    }

    c.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  }

  // ---------------- EFFECTS & OVERLAYS ----------------

  function drawEffect(c, effect, t) {
    if (!effect || effect === "none") return;

    c.save();
    if (effect === "snow") {
      particles.forEach((p) => {
        const py = ((p.y * H + t * (70 + p.v * 95)) % (H + 40)) - 20;
        const px = ((p.x * W + Math.sin(t * 1.4 + p.phase) * 32 + t * 22) % (W + 40)) - 20;
        const r = 1.8 + p.s * 3.8;
        c.globalAlpha = 0.35 + p.s * 0.55;
        c.fillStyle = "#f8fafc";
        c.beginPath();
        c.arc(px, py, r, 0, Math.PI * 2);
        c.fill();
      });
    } else if (effect === "rain") {
      c.strokeStyle = "rgba(186,230,253,0.45)";
      c.lineWidth = 2;
      particles.forEach((p) => {
        const py = ((p.y * H + t * (620 + p.v * 260)) % (H + 80)) - 40;
        const px = ((p.x * W - t * 140) % (W + 80) + W + 80) % (W + 80) - 40;
        c.beginPath();
        c.moveTo(px, py);
        c.lineTo(px - 10, py + 34 + p.s * 18);
        c.stroke();
      });
    } else if (effect === "dust_gold") {
      particles.slice(0, 52).forEach((p) => {
        const py = ((p.y * H - t * (28 + p.v * 40)) % H + H) % H;
        const px = (p.x * W + Math.sin(t * 0.9 + p.phase) * 28 + W) % W;
        c.globalAlpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2.6 + p.phase));
        c.fillStyle = "#fde68a";
        c.beginPath();
        c.arc(px, py, 2 + p.s * 4, 0, Math.PI * 2);
        c.fill();
      });
    } else if (effect === "leaves") {
      const cols = ["#f59e0b", "#ea580c", "#84cc16", "#ca8a04"];
      particles.slice(0, 28).forEach((p, idx) => {
        const py = ((p.y * H + t * (65 + p.v * 55)) % (H + 60)) - 30;
        const px = ((p.x * W + Math.sin(t * 1.8 + p.phase) * 58 + t * 28) % (W + 60)) - 30;
        c.save();
        c.translate(px, py);
        c.rotate(t * 1.7 + p.phase);
        c.fillStyle = cols[idx % cols.length];
        c.globalAlpha = 0.85;
        c.beginPath();
        c.ellipse(0, 0, 12 * p.s + 5, 5 * p.s + 2.5, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
      });
    } else if (effect === "sun_rays") {
      c.globalCompositeOperation = "screen";
      for (let i = 0; i < 4; i++) {
        const rx = 80 + i * 165 + Math.sin(t * 0.6 + i) * 28;
        const rg = c.createLinearGradient(rx, 0, rx + 210, H * 0.9);
        rg.addColorStop(0, "rgba(254,240,138,0.22)");
        rg.addColorStop(1, "rgba(254,240,138,0)");
        c.fillStyle = rg;
        c.beginPath();
        c.moveTo(rx - 30, 0);
        c.lineTo(rx + 95, 0);
        c.lineTo(rx + 320, H);
        c.lineTo(rx + 120, H);
        c.closePath();
        c.fill();
      }
    } else if (effect === "torch_beam") {
      const sweep = Math.sin(t * 1.3) * 140;
      const g = c.createLinearGradient(360, 740, 360 + sweep, 160);
      g.addColorStop(0, "rgba(254,240,138,0.42)");
      g.addColorStop(1, "rgba(254,240,138,0)");
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(352, 740);
      c.lineTo(368, 740);
      c.lineTo(540 + sweep, 110);
      c.lineTo(180 + sweep, 110);
      c.closePath();
      c.fill();
    } else if (effect === "divine_glow") {
      c.save();
      c.translate(W / 2, H * 0.44);
      c.rotate(t * 0.25);
      c.globalCompositeOperation = "screen";
      for (let i = 0; i < 12; i++) {
        c.rotate((Math.PI * 2) / 12);
        const rg = c.createLinearGradient(0, 0, 0, -480);
        rg.addColorStop(0, "rgba(254,240,138,0.28)");
        rg.addColorStop(1, "rgba(254,240,138,0)");
        c.fillStyle = rg;
        c.beginPath();
        c.moveTo(-26, 0);
        c.lineTo(26, 0);
        c.lineTo(74, -480);
        c.lineTo(-74, -480);
        c.closePath();
        c.fill();
      }
      c.restore();
    }
    c.restore();
  }

  function formatTimerText(fromStr, toStr, p) {
    const f = String(fromStr || "").trim();
    const t = String(toStr || "").trim();
    if (!f && !t) return "TIME";
    if (!t) return f;
    if (!f) return t;
    const m1 = f.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    const m2 = t.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    if (m1 && m2) {
      const n1 = parseFloat(m1[1]);
      const n2 = parseFloat(m2[1]);
      const val = Math.round(n1 + (n2 - n1) * p);
      return `${val} ${m2[2] || m1[2]}`.trim();
    }
    return p < 0.5 ? f : t;
  }

  function drawTimeJumpClock(c, scene, p) {
    const cx = W / 2;
    const cy = H * 0.46;
    const r = 158;

    c.save();
    // Dim backdrop circle
    c.fillStyle = "rgba(5,11,24,0.82)";
    c.beginPath();
    c.arc(cx, cy, r + 26, 0, Math.PI * 2);
    c.fill();

    // Base ring
    c.strokeStyle = "rgba(148,163,184,0.28)";
    c.lineWidth = 18;
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.stroke();

    // Progress arc
    const sweep = Math.PI * 2 * (0.1 + 0.85 * easeInOut(p));
    c.strokeStyle = "#fbbf24";
    c.lineWidth = 18;
    c.lineCap = "round";
    c.beginPath();
    c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + sweep);
    c.stroke();

    // Clock tick marks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      c.strokeStyle = "rgba(226,232,240,0.45)";
      c.lineWidth = i % 3 === 0 ? 5 : 2;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * (r - 36), cy + Math.sin(a) * (r - 36));
      c.lineTo(cx + Math.cos(a) * (r - 22), cy + Math.sin(a) * (r - 22));
      c.stroke();
    }

    // Center text
    const txt = formatTimerText(scene.timerFrom, scene.timerTo, p);
    c.fillStyle = "#f8fafc";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = '800 54px system-ui, "Noto Sans Devanagari", sans-serif';
    c.fillText(txt, cx, cy);

    if (scene.badgeSub) {
      c.fillStyle = "#fcd34d";
      c.font = '700 22px system-ui, "Noto Sans Devanagari", sans-serif';
      c.fillText(scene.badgeSub, cx, cy + 56);
    }
    c.restore();
  }

  function wrapLines(c, text, maxW) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (c.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines.slice(0, 4);
  }

  function drawBadgesAndSubtitles(c, scene) {
    // Top badge
    if (scene.badgeTop) {
      c.save();
      c.font = '800 25px system-ui, "Noto Sans Devanagari", sans-serif';
      const tw = c.measureText(scene.badgeTop).width;
      const bw = Math.min(W - 80, tw + 54);
      const bx = (W - bw) / 2;
      const by = 112;
      roundRectPath(c, bx, by, bw, 52, 26);
      c.fillStyle = "rgba(7,11,20,0.78)";
      c.fill();
      c.strokeStyle = "#f59e0b";
      c.lineWidth = 2.5;
      c.stroke();

      c.fillStyle = "#fef3c7";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(scene.badgeTop, W / 2, by + 27);
      c.restore();
    }

    // Sub badge (except time_jump where it lives inside the dial)
    if (scene.badgeSub && scene.pattern !== "time_jump") {
      c.save();
      c.font = '700 20px system-ui, "Noto Sans Devanagari", sans-serif';
      const tw = c.measureText(scene.badgeSub).width;
      const bw = Math.min(W - 100, tw + 40);
      const bx = (W - bw) / 2;
      const by = 176;
      roundRectPath(c, bx, by, bw, 38, 19);
      c.fillStyle = "rgba(14,165,233,0.22)";
      c.fill();
      c.strokeStyle = "rgba(56,189,248,0.65)";
      c.lineWidth = 1.8;
      c.stroke();
      c.fillStyle = "#e0f2fe";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(scene.badgeSub, W / 2, by + 20);
      c.restore();
    }

    // Narration caption box
    if (scene.narration) {
      c.save();
      c.font = '700 30px system-ui, "Noto Sans Devanagari", sans-serif';
      const lines = wrapLines(c, scene.narration, W - 116);
      const lh = 42;
      const boxH = lines.length * lh + 32;
      const by = H - 235 - boxH / 2;
      roundRectPath(c, 42, by, W - 84, boxH, 20);
      c.fillStyle = "rgba(4,7,14,0.78)";
      c.fill();
      c.strokeStyle = "rgba(255,255,255,0.16)";
      c.lineWidth = 1.5;
      c.stroke();

      c.fillStyle = "#f8fafc";
      c.textAlign = "center";
      c.textBaseline = "top";
      lines.forEach((ln, i) => {
        c.fillText(ln, W / 2, by + 16 + i * lh);
      });
      c.restore();
    }
  }

  function drawSafeZone(c) {
    c.save();
    c.strokeStyle = "rgba(248,113,113,0.75)";
    c.lineWidth = 2.5;
    c.setLineDash([12, 10]);
    c.strokeRect(48, 150, W - 150, H - 410);
    c.setLineDash([]);
    c.fillStyle = "rgba(248,113,113,0.9)";
    c.font = "700 18px system-ui, sans-serif";
    c.fillText("REEL SAFE ZONE", 60, 140);
    c.restore();
  }

  function drawVignette(c, strong) {
    const g = c.createRadialGradient(W / 2, H * 0.48, strong ? 180 : 280, W / 2, H * 0.5, 760);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, strong ? "rgba(2,6,16,0.72)" : "rgba(2,6,16,0.42)");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
  }

  // ---------------- MAIN FRAME RENDERER ----------------

  function renderFrame(explicitTime) {
    if (!canvas || !ctx) return;
    const scenes = core.state.scenes;
    const scene = scenes[core.state.activeSceneIdx];

    if (!scene) {
      ctx.fillStyle = "#060b16";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#94a3b8";
      ctx.textAlign = "center";
      ctx.font = '600 26px system-ui, "Noto Sans Devanagari", sans-serif';
      ctx.fillText("पहले स्क्रिप्ट बनाएँ या कोई Demo लोड करें", W / 2, H / 2);
      return;
    }

    const dur = Math.max(2, Number(scene.duration || 5));
    const t = typeof explicitTime === "number" ? explicitTime : clamp(currentLocalTime, 0, dur);
    const p = clamp(t / dur, 0, 1);

    // Update time label
    const ind = el("timeIndicator");
    if (ind) {
      ind.textContent = `सीन ${core.state.activeSceneIdx + 1} / ${scenes.length} · ${t.toFixed(1)}s / ${dur}s`;
    }

    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#04070e";
    ctx.fillRect(0, 0, W, H);

    // Slide transition offset
    let slideX = 0;
    if (playMode !== "none" && scene.transition === "slide" && t < 0.38) {
      slideX = (1 - easeInOut(t / 0.38)) * W * 0.45;
    }

    // Camera transform
    let camScale = 1.02;
    let camX = slideX;
    let camY = 0;
    const ep = easeInOut(p);
    if (scene.camera === "zoom_in") camScale = 1.0 + ep * 0.14;
    else if (scene.camera === "zoom_out") camScale = 1.14 - ep * 0.14;
    else if (scene.camera === "pan_lr") {
      camScale = 1.16;
      camX += -46 + ep * 92;
    } else if (scene.camera === "tilt_down") {
      camScale = 1.16;
      camY += -50 + ep * 100;
    } else if (scene.camera === "shake") {
      camScale = 1.08;
      camX += Math.sin(t * 28) * 9 + Math.cos(t * 17) * 4;
      camY += Math.cos(t * 24) * 7;
    }

    ctx.save();
    ctx.translate(W / 2 + camX, H / 2 + camY);
    ctx.scale(camScale, camScale);
    ctx.translate(-W / 2, -H / 2);

    // 1. Background
    drawBgAny(ctx, scene.bgRef, t, scene.pattern === "travel");

    // 2. Pattern-based character composition
    if (scene.pattern === "wide") {
      if (scene.char1Ref) drawCharacterAny(ctx, scene.char1Ref, W * 0.5, 965, 360, t, false);
      if (scene.char2Ref) drawCharacterAny(ctx, scene.char2Ref, W * 0.72, 960, 290, t, false);
    } else if (scene.pattern === "dialogue") {
      if (scene.char1Ref) drawCharacterAny(ctx, scene.char1Ref, W * 0.28, 975, 455, t, false);
      if (scene.char2Ref) drawCharacterAny(ctx, scene.char2Ref, W * 0.72, 975, 455, t, false);
    } else if (scene.pattern === "travel") {
      const walkX = W * (0.28 + ep * 0.44);
      if (scene.char1Ref) drawCharacterAny(ctx, scene.char1Ref, walkX, 975, 420, t, true);
      if (scene.char2Ref) drawCharacterAny(ctx, scene.char2Ref, walkX - 155, 965, 340, t, true);
    } else if (scene.pattern === "closeup") {
      ctx.fillStyle = "rgba(4,7,14,0.38)";
      ctx.fillRect(0, 0, W, H);
      if (scene.char1Ref) drawCharacterAny(ctx, scene.char1Ref, W * 0.5, 1080, 680, t, false);
    } else if (scene.pattern === "split_vertical") {
      // Glowing seam separating top surface and bottom chamber
      ctx.fillStyle = "rgba(2,6,16,0.52)";
      ctx.fillRect(0, H * 0.48, W, H * 0.52);
      if (scene.char2Ref) drawCharacterAny(ctx, scene.char2Ref, W * 0.52, H * 0.45, 290, t, false);
      if (scene.char1Ref) drawCharacterAny(ctx, scene.char1Ref, W * 0.5, 975, 390, t, false);

      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, H * 0.48);
      ctx.lineTo(W, H * 0.48);
      ctx.stroke();

      // Animated pulse indicator arrow between surface and below
      const py = H * 0.48 + 30 + ((t * 50) % 75);
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.moveTo(W * 0.5, py + 18);
      ctx.lineTo(W * 0.5 - 12, py);
      cFill(ctx, W * 0.5 + 12, py);
    } else if (scene.pattern === "time_jump") {
      ctx.fillStyle = "rgba(4,7,14,0.52)";
      ctx.fillRect(0, 0, W, H);
      drawTimeJumpClock(ctx, scene, p);
    } else if (scene.pattern === "twist") {
      const pulse = 1 + 0.08 * Math.sin(t * 7);
      const ring = ctx.createRadialGradient(W / 2, H * 0.52, 40, W / 2, H * 0.52, 340 * pulse);
      ring.addColorStop(0, "rgba(239,68,68,0.45)");
      ring.addColorStop(0.55, "rgba(245,158,11,0.18)");
      ring.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = ring;
      ctx.fillRect(0, 0, W, H);
      if (scene.char1Ref) drawCharacterAny(ctx, scene.char1Ref, W * 0.5, 1005, 550, t, false);
      if (scene.char2Ref) drawCharacterAny(ctx, scene.char2Ref, W * 0.78, 975, 340, t, false);
    }

    // 3. Atmospheric Effect
    drawEffect(ctx, scene.effect, t);
    ctx.restore();

    // 4. Vignette & Top/Bottom Cinematic Text
    drawVignette(ctx, scene.pattern === "twist" || scene.pattern === "closeup");
    drawBadgesAndSubtitles(ctx, scene);

    if (el("chkSafeZone") && el("chkSafeZone").checked) {
      drawSafeZone(ctx);
    }

    // 5. Transitions (during active playback only)
    if (playMode !== "none") {
      if (scene.transition === "fade") {
        let a = 0;
        if (t < 0.32) a = 1 - t / 0.32;
        else if (t > dur - 0.28) a = (t - (dur - 0.28)) / 0.28;
        if (a > 0) {
          ctx.fillStyle = `rgba(3,6,14,${clamp(a, 0, 1)})`;
          ctx.fillRect(0, 0, W, H);
        }
      } else if (scene.transition === "flash" && t < 0.28) {
        const a = 1 - t / 0.28;
        ctx.fillStyle = `rgba(255,255,255,${clamp(a * 0.85, 0, 1)})`;
        ctx.fillRect(0, 0, W, H);
      }
    }

    ctx.restore();
  }

  function cFill(c, x, y) {
    c.lineTo(x, y);
    c.closePath();
    c.fill();
  }

  // ---------------- PLAYBACK LOOP ----------------

  function stopPlayback() {
    playMode = "none";
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    renderFrame(currentLocalTime);
  }

  function tick(now) {
    if (playMode === "none") return;
    const scene = core.state.scenes[core.state.activeSceneIdx];
    if (!scene) {
      stopPlayback();
      return;
    }
    const dur = Math.max(2, Number(scene.duration || 5));
    const elapsed = (now - sceneStartMs) / 1000;
    currentLocalTime = elapsed;

    if (elapsed >= dur) {
      if (playMode === "all" && core.state.activeSceneIdx < core.state.scenes.length - 1) {
        core.state.activeSceneIdx++;
        renderSceneList();
        syncEditorFromScene();
        sceneStartMs = now;
        currentLocalTime = 0;
      } else if (playMode === "scene") {
        sceneStartMs = now;
        currentLocalTime = 0;
      } else {
        currentLocalTime = dur * 0.5;
        stopPlayback();
        return;
      }
    }

    renderFrame(currentLocalTime);
    rafId = requestAnimationFrame(tick);
  }

  function startPlayback(mode) {
    if (!core.state.scenes.length) {
      core.toast("पहले कोई Demo लोड करें या स्क्रिप्ट बनाएँ।");
      return;
    }
    if (mode === "all") {
      core.state.activeSceneIdx = 0;
      renderSceneList();
      syncEditorFromScene();
    }
    playMode = mode;
    currentLocalTime = 0;
    sceneStartMs = performance.now();
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  }

  // ---------------- DEMAND LISTS & SELECTORS ----------------

  function renderDemandLists() {
    const bgBox = el("demandBgList");
    const chBox = el("demandCharList");

    if (bgBox) {
      const bgs = core.state.demandBgs || [];
      if (!bgs.length) {
        bgBox.innerHTML = '<div class="hint">पहले स्क्रिप्ट बनाएँ या कोई Demo लोड करें।</div>';
      } else {
        bgBox.innerHTML = bgs
          .map((item, i) => {
            const match = findCatalogMatch(item, true);
            const badge = match
              ? '<span class="badge badge-ok">✓ गैलरी में</span>'
              : '<span class="badge badge-miss">बाकी</span>';
            return `
              <div class="demand-item">
                <div style="flex:1; min-width:0;">
                  <div style="font-weight:700;">${esc(item.name)} <small style="color:var(--muted);">(${esc(item.ratio || "9:16")})</small></div>
                  <div class="hint" style="margin:2px 0 0;">${esc(String(item.prompt || "").slice(0, 90))}</div>
                </div>
                <div class="row-tight" style="flex:0 0 auto;">
                  ${badge}
                  ${
                    match
                      ? ""
                      : `<button class="btn btn-sm btn-primary" data-bg-make="${i}">बनाएँ →</button>`
                  }
                </div>
              </div>`;
          })
          .join("");
        bgBox.querySelectorAll("[data-bg-make]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const it = core.state.demandBgs[Number(btn.getAttribute("data-bg-make"))];
            if (window.AssetsStudio) window.AssetsStudio.prefillBg(it);
          });
        });
      }
    }

    if (chBox) {
      const chs = core.state.demandChars || [];
      if (!chs.length) {
        chBox.innerHTML = '<div class="hint">पहले स्क्रिप्ट बनाएँ या कोई Demo लोड करें।</div>';
      } else {
        chBox.innerHTML = chs
          .map((item, i) => {
            const match = findCatalogMatch(item, false);
            const badge = match
              ? '<span class="badge badge-ok">✓ गैलरी में</span>'
              : '<span class="badge badge-miss">बाकी</span>';
            const typeLbl = item.type === "prop" ? "Prop" : "Char";
            return `
              <div class="demand-item">
                <div style="flex:1; min-width:0;">
                  <div style="font-weight:700;">${esc(item.name)} <small style="color:var(--muted);">(${typeLbl})</small></div>
                  <div class="hint" style="margin:2px 0 0;">${esc(String(item.prompt || "").slice(0, 90))}</div>
                </div>
                <div class="row-tight" style="flex:0 0 auto;">
                  ${badge}
                  ${
                    match
                      ? ""
                      : `<button class="btn btn-sm btn-primary" data-ch-make="${i}">बनाएँ →</button>`
                  }
                </div>
              </div>`;
          })
          .join("");
        chBox.querySelectorAll("[data-ch-make]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const it = core.state.demandChars[Number(btn.getAttribute("data-ch-make"))];
            if (window.AssetsStudio) window.AssetsStudio.prefillChar(it);
          });
        });
      }
    }
  }

  function buildAssetOptions(wantBg, includeNone) {
    const cat = (core.state.catalog || []).filter((x) =>
      wantBg ? x.type === "background" : x.type !== "background"
    );
    const demos = wantBg ? DEMO_BGS : DEMO_CHARS;
    let html = includeNone ? '<option value="">— कोई नहीं —</option>' : "";
    if (cat.length) {
      html += `<optgroup label="GitHub गैलरी">${cat
        .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
        .join("")}</optgroup>`;
    }
    html += `<optgroup label="बिल्ट-इन Demo लुक">${demos
      .map((d) => `<option value="${esc(d.id)}">${esc(d.label)}</option>`)
      .join("")}</optgroup>`;
    return html;
  }

  function refreshAllSelectors() {
    const bgSel = el("edBgRef");
    const c1Sel = el("edChar1Ref");
    const c2Sel = el("edChar2Ref");
    if (bgSel) bgSel.innerHTML = buildAssetOptions(true, false);
    if (c1Sel) c1Sel.innerHTML = buildAssetOptions(false, true);
    if (c2Sel) c2Sel.innerHTML = buildAssetOptions(false, true);
    renderSceneList();
    syncEditorFromScene();
  }

  function renderSceneList() {
    const box = el("sceneList");
    if (!box) return;
    const list = core.state.scenes || [];
    if (!list.length) {
      box.innerHTML = '<div class="hint">कोई सीन नहीं है — "+ नया सीन" या Demo लोड करें।</div>';
      return;
    }
    box.innerHTML = list
      .map((sc, i) => {
        const active = i === core.state.activeSceneIdx ? "active" : "";
        return `
          <div class="scene-list-item ${active}" data-scene-idx="${i}">
            <div class="s-head">
              <span>सीन ${i + 1} · ${esc(sc.pattern)}</span>
              <span>${esc(sc.duration)}s</span>
            </div>
            <div class="s-text">${esc(sc.narration || sc.badgeTop || "—")}</div>
          </div>`;
      })
      .join("");

    box.querySelectorAll("[data-scene-idx]").forEach((div) => {
      div.addEventListener("click", () => {
        stopPlayback();
        core.state.activeSceneIdx = Number(div.getAttribute("data-scene-idx"));
        currentLocalTime = Math.max(0.8, Number((core.state.scenes[core.state.activeSceneIdx] || {}).duration || 5) * 0.45);
        renderSceneList();
        syncEditorFromScene();
        renderFrame(currentLocalTime);
      });
    });
  }

  function syncEditorFromScene() {
    const sc = core.state.scenes[core.state.activeSceneIdx];
    if (!sc) return;
    el("edPattern").value = PATTERNS.includes(sc.pattern) ? sc.pattern : "wide";
    el("edCamera").value = CAMERAS.includes(sc.camera) ? sc.camera : "zoom_in";
    el("edEffect").value = EFFECTS.includes(sc.effect) ? sc.effect : "none";
    el("edTransition").value = TRANSITIONS.includes(sc.transition) ? sc.transition : "fade";
    el("edDurationLabel").textContent = `${sc.duration || 5}s`;
    el("edBgRef").value = sc.bgRef || DEMO_BGS[0].id;
    el("edChar1Ref").value = sc.char1Ref || "";
    el("edChar2Ref").value = sc.char2Ref || "";
    el("edBadgeTop").value = sc.badgeTop || "";
    el("edBadgeSub").value = sc.badgeSub || "";
    el("edTimerFrom").value = sc.timerFrom || "";
    el("edTimerTo").value = sc.timerTo || "";
    el("edNarration").value = sc.narration || "";
  }

  function bindEditorControls() {
    const update = (fn) => {
      const sc = core.state.scenes[core.state.activeSceneIdx];
      if (!sc) return;
      fn(sc);
      renderSceneList();
      if (playMode === "none") renderFrame(currentLocalTime);
    };

    el("edPattern").addEventListener("change", (e) => update((s) => (s.pattern = e.target.value)));
    el("edCamera").addEventListener("change", (e) => update((s) => (s.camera = e.target.value)));
    el("edEffect").addEventListener("change", (e) => update((s) => (s.effect = e.target.value)));
    el("edTransition").addEventListener("change", (e) => update((s) => (s.transition = e.target.value)));
    el("edBgRef").addEventListener("change", (e) => update((s) => (s.bgRef = e.target.value)));
    el("edChar1Ref").addEventListener("change", (e) => update((s) => (s.char1Ref = e.target.value)));
    el("edChar2Ref").addEventListener("change", (e) => update((s) => (s.char2Ref = e.target.value)));
    el("edBadgeTop").addEventListener("input", (e) => update((s) => (s.badgeTop = e.target.value)));
    el("edBadgeSub").addEventListener("input", (e) => update((s) => (s.badgeSub = e.target.value)));
    el("edTimerFrom").addEventListener("input", (e) => update((s) => (s.timerFrom = e.target.value)));
    el("edTimerTo").addEventListener("input", (e) => update((s) => (s.timerTo = e.target.value)));
    el("edNarration").addEventListener("input", (e) => update((s) => (s.narration = e.target.value)));

    el("btnDurMinus").addEventListener("click", () =>
      update((s) => {
        s.duration = Math.max(2, Number(s.duration || 5) - 1);
        el("edDurationLabel").textContent = `${s.duration}s`;
      })
    );
    el("btnDurPlus").addEventListener("click", () =>
      update((s) => {
        s.duration = Math.min(20, Number(s.duration || 5) + 1);
        el("edDurationLabel").textContent = `${s.duration}s`;
      })
    );

    el("btnAddScene").addEventListener("click", () => {
      stopPlayback();
      const base = core.state.scenes[core.state.activeSceneIdx] || {};
      core.state.scenes.push({
        pattern: "wide",
        camera: "zoom_in",
        effect: base.effect || "none",
        transition: "fade",
        duration: 5,
        bgRef: base.bgRef || DEMO_BGS[0].id,
        char1Ref: base.char1Ref || "",
        char2Ref: "",
        badgeTop: "नया सीन",
        badgeSub: "",
        timerFrom: "",
        timerTo: "",
        narration: "यहाँ इस सीन की हिंदी लाइन लिखें।",
      });
      core.state.activeSceneIdx = core.state.scenes.length - 1;
      currentLocalTime = 2;
      renderSceneList();
      syncEditorFromScene();
      renderFrame(currentLocalTime);
    });

    el("btnDeleteScene").addEventListener("click", () => {
      if (core.state.scenes.length <= 1) {
        core.toast("कम से कम 1 सीन रखना ज़रूरी है।");
        return;
      }
      stopPlayback();
      core.state.scenes.splice(core.state.activeSceneIdx, 1);
      core.state.activeSceneIdx = Math.max(0, core.state.activeSceneIdx - 1);
      renderSceneList();
      syncEditorFromScene();
      renderFrame(currentLocalTime);
    });

    el("chkSafeZone").addEventListener("change", () => renderFrame(currentLocalTime));
    el("btnPlayAll").addEventListener("click", () => startPlayback("all"));
    el("btnPlayScene").addEventListener("click", () => startPlayback("scene"));
    el("btnPause").addEventListener("click", stopPlayback);
    el("btnSnapshot").addEventListener("click", () => {
      try {
        renderFrame(currentLocalTime);
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = `story-scene-${core.state.activeSceneIdx + 1}.png`;
        a.click();
        core.toast("PNG फ़्रेम डाउनलोड हो गया!");
      } catch (e) {
        core.toast(`Snapshot error: ${e.message}`);
      }
    });
  }

  // ---------------- DEMOS & GEMINI SCRIPTING ----------------

  function loadDemoRescue(openPreview) {
    stopPlayback();
    core.state.storyTitle = "Himalaya Rescue Demo";
    core.state.researchSummary = "Demo: बर्फ़ीले तूफ़ान में फँसे पर्वतारोही और रेस्क्यू टीम की 5 घंटे की जद्दोजहद।";
    core.state.demandBgs = [
      { name: "बर्फ़ीला तूफ़ान पहाड़", ratio: "9:16", tags: ["himalaya", "snow"], prompt: "dramatic Himalayan twilight mountain ridge during blizzard, crisp flat vector editorial depth, dark navy and glowing cyan mist" },
      { name: "बर्फ़ की सुरंग", ratio: "9:16", tags: ["tunnel", "ice"], prompt: "steep icy mountain cavern cross section cutaway view, faint warm glow inside chamber below, dark suspense lighting" },
      { name: "सुनहरा बेस कैंप", ratio: "9:16", tags: ["camp", "sunrise"], prompt: "alpine base camp at golden sunrise with glowing expedition tents and distant snow peaks" },
    ];
    core.state.demandChars = [
      { name: "पर्वतारोही", type: "character", ratio: "3:4", tags: ["climber", "rescue"], prompt: "mountaineer wearing bright orange winter jacket, backpack, helmet with headlamp, standing full body" },
      { name: "रेस्क्यू टीम", type: "character", ratio: "3:4", tags: ["rescuer"], prompt: "mountain rescue team member in cyan jacket with helmet light and ice rope, full body" },
    ];
    core.state.scenes = [
      {
        pattern: "wide",
        camera: "zoom_in",
        effect: "snow",
        transition: "fade",
        duration: 5,
        bgRef: "demo:bg_snow_storm",
        char1Ref: "demo:char_climber",
        char2Ref: "",
        badgeTop: "ALTITUDE 5,200 M",
        badgeSub: "ZERO VISIBILITY",
        timerFrom: "",
        timerTo: "",
        narration: "रात के दो बजे बर्फ़ीला तूफ़ान आया… और पहाड़ की ऊँचाई पर एक अकेला पर्वतारोही रास्ता भटक गया।",
      },
      {
        pattern: "split_vertical",
        camera: "tilt_down",
        effect: "torch_beam",
        transition: "fade",
        duration: 6,
        bgRef: "demo:bg_snow_tunnel",
        char1Ref: "demo:char_climber",
        char2Ref: "demo:char_rescuer",
        badgeTop: "40 FEET BELOW",
        badgeSub: "SIGNAL LOST",
        timerFrom: "",
        timerTo: "",
        narration: "ऊपर रेस्क्यू टीम टॉर्च लेकर खोज रही थी, और चालीस फ़ीट नीचे बर्फ़ की दरार में वो ज़िंदा था।",
      },
      {
        pattern: "time_jump",
        camera: "zoom_in",
        effect: "snow",
        transition: "flash",
        duration: 5,
        bgRef: "demo:bg_snow_storm",
        char1Ref: "",
        char2Ref: "",
        badgeTop: "OXYGEN DROPPING",
        badgeSub: "TIME PASSED",
        timerFrom: "1 HR",
        timerTo: "5 HRS",
        narration: "एक घंटा… फिर पाँच घंटे बीत गए, और तापमान माइनस बीस डिग्री तक गिर चुका था।",
      },
      {
        pattern: "dialogue",
        camera: "zoom_out",
        effect: "sun_rays",
        transition: "fade",
        duration: 5,
        bgRef: "demo:bg_base_camp",
        char1Ref: "demo:char_climber",
        char2Ref: "demo:char_rescuer",
        badgeTop: "STORM CLEARED",
        badgeSub: "MORNING RESCUE",
        timerFrom: "",
        timerTo: "",
        narration: "सुबह की पहली किरण के साथ उसे बाहर निकाल लिया गया — हिम्मत ने तूफ़ान को हरा दिया।",
      },
    ];
    core.state.activeSceneIdx = 0;
    currentLocalTime = 2;
    showResearchBox(core.state.researchSummary);
    renderDemandLists();
    refreshAllSelectors();
    if (openPreview) {
      core.switchTab("preview");
      core.toast("Himalaya Rescue Demo लोड हो गया — ▶ चलाकर देखें!");
    } else {
      renderFrame(currentLocalTime);
    }
  }

  function loadDemoBarbarik() {
    stopPlayback();
    core.state.storyTitle = "Barbarik 2D Demo";
    core.state.researchSummary = "Demo: महाभारत के वीर बर्बरीक, तीन दिव्य बाण और श्री कृष्ण के संवाद की संक्षिप्त कहानी।";
    core.state.demandBgs = [
      { name: "कुरुक्षेत्र संध्या", ratio: "9:16", tags: ["mahabharat", "war"], prompt: "epic ancient Indian battlefield horizon at golden crimson dusk with distant war banners and haze" },
      { name: "सुनहरा घना जंगल", ratio: "9:16", tags: ["forest", "mythic"], prompt: "ancient sunlit Indian banyan forest with volumetric golden light shafts and serene mist" },
      { name: "दिव्य मंदिर शिखर", ratio: "9:16", tags: ["temple", "divine"], prompt: "majestic ancient hilltop sanctuary silhouette glowing under warm twilight sky" },
    ];
    core.state.demandChars = [
      { name: "वीर बर्बरीक", type: "character", ratio: "3:4", tags: ["mahabharat", "hero"], prompt: "young mythic Indian warrior Barbarik wearing ornate crimson-gold armor, holding bow and three glowing golden arrows, full body" },
      { name: "श्री कृष्ण", type: "character", ratio: "3:4", tags: ["krishna", "mahabharat"], prompt: "Lord Krishna serene standing posture in golden pitambari sash and peacock crown with gentle divine rim light, full body" },
      { name: "नीला घोड़ा", type: "character", ratio: "1:1", tags: ["horse", "mythic"], prompt: "noble stylized blue Indian war horse standing proudly with golden bridle" },
      { name: "तीन दिव्य बाण", type: "prop", ratio: "1:1", tags: ["arrows", "prop"], prompt: "three glowing legendary golden arrows radiating mystic sparks" },
    ];
    core.state.scenes = [
      {
        pattern: "travel",
        camera: "pan_lr",
        effect: "dust_gold",
        transition: "fade",
        duration: 6,
        bgRef: "demo:bg_kurukshetra_dusk",
        char1Ref: "demo:char_blue_horse",
        char2Ref: "demo:char_barbarik",
        badgeTop: "कुरुक्षेत्र की ओर",
        badgeSub: "सिर्फ़ तीन बाण",
        timerFrom: "",
        timerTo: "",
        narration: "कुरुक्षेत्र की धरती पर एक ऐसा योद्धा चला था, जिसके पास पूरा युद्ध समाप्त करने वाले सिर्फ़ तीन बाण थे।",
      },
      {
        pattern: "closeup",
        camera: "zoom_in",
        effect: "divine_glow",
        transition: "flash",
        duration: 5,
        bgRef: "demo:bg_sacred_forest",
        char1Ref: "demo:char_three_arrows",
        char2Ref: "",
        badgeTop: "तीन अमोघ बाण",
        badgeSub: "अद्भुत वरदान",
        timerFrom: "",
        timerTo: "",
        narration: "पहला बाण निशाने चुनता, दूसरा जिन्हें बचाना हो उन्हें चिह्नित करता, और तीसरा सब समाप्त कर देता।",
      },
      {
        pattern: "dialogue",
        camera: "zoom_out",
        effect: "sun_rays",
        transition: "fade",
        duration: 6,
        bgRef: "demo:bg_sacred_forest",
        char1Ref: "demo:char_krishna",
        char2Ref: "demo:char_barbarik",
        badgeTop: "एक गंभीर प्रश्न",
        badgeSub: "बर्बरीक की प्रतिज्ञा",
        timerFrom: "",
        timerTo: "",
        narration: "श्री कृष्ण मुस्कुराए और बोले — तुम किसकी ओर से लड़ोगे? बर्बरीक ने कहा, जो पक्ष कमजोर होगा, मैं उसके साथ रहूँगा।",
      },
      {
        pattern: "twist",
        camera: "shake",
        effect: "divine_glow",
        transition: "flash",
        duration: 5,
        bgRef: "demo:bg_sky_sanctuary",
        char1Ref: "demo:char_barbarik",
        char2Ref: "",
        badgeTop: "महान त्याग",
        badgeSub: "शीश के दानी",
        timerFrom: "",
        timerTo: "",
        narration: "तभी युद्ध का सबसे बड़ा रहस्य खुला — और बर्बरीक को हमेशा के लिए शीश के दानी का अमर सम्मान मिला।",
      },
    ];
    core.state.activeSceneIdx = 0;
    currentLocalTime = 2;
    showResearchBox(core.state.researchSummary);
    renderDemandLists();
    refreshAllSelectors();
    core.switchTab("preview");
    core.toast("Barbarik 2D Demo लोड हो गया — ▶ चलाकर देखें!");
  }

  function showResearchBox(text) {
    const rb = el("researchBox");
    if (!rb) return;
    if (text) {
      rb.style.display = "block";
      rb.textContent = `📌 ${text}`;
    } else {
      rb.style.display = "none";
    }
  }

  async function generateScriptWithGemini() {
    const topic = el("storyTopic").value.trim();
    if (!topic) {
      core.toast("पहले कहानी का टॉपिक लिखें।");
      el("storyTopic").focus();
      return;
    }
    const mood = el("storyMood").value;
    const count = Number(el("storyScenesCount").value || 6);
    const notes = el("storyNotes").value.trim();
    const style = core.getStyle();
    const btn = el("btnGenScript");
    btn.disabled = true;
    btn.textContent = "⏳ स्क्रिप्ट बन रही है...";

    const prompt = `
You are a senior Hindi vertical-reel (9:16) story director.
Topic: ${topic}
Mood pack: ${mood}
Number of scenes: ${count}
Visual style: ${style.label}
Extra user instructions: ${notes || "Make it gripping, clear, and eye-catching."}

Return STRICT valid JSON only (no markdown fences) in this exact schema:
{
  "title": "short catchy English/Hindi slug title",
  "researchSummary": "2 line Hindi summary of the story arc",
  "backgrounds": [
    { "name": "short name", "ratio": "9:16 or 16:9", "tags": ["tag1","tag2"], "prompt": "rich English visual environment prompt, empty scene, no people, no text" }
  ],
  "characters": [
    { "name": "short name", "type": "character or prop", "ratio": "3:4 or 1:1", "tags": ["tag1","tag2"], "prompt": "clear isolated full-body English visual prompt, single subject, no text" }
  ],
  "scenes": [
    {
      "pattern": "one of: wide, dialogue, travel, closeup, split_vertical, time_jump, twist",
      "camera": "one of: zoom_in, zoom_out, pan_lr, tilt_down, shake, static",
      "effect": "one of: none, snow, leaves, dust_gold, sun_rays, torch_beam, rain, divine_glow",
      "transition": "one of: fade, cut, flash, slide",
      "duration": 5,
      "bgName": "exact name from backgrounds array",
      "char1Name": "exact name from characters array or empty string",
      "char2Name": "exact name from characters array or empty string",
      "badgeTop": "very short Hindi or English badge (max 4 words)",
      "badgeSub": "optional short sub-badge",
      "timerFrom": "only for time_jump else empty",
      "timerTo": "only for time_jump else empty",
      "narration": "crisp engaging Hindi voiceover line (1 sentence)"
    }
  ]
}
Keep backgrounds between 2-4 unique entries and characters/props between 2-5 entries. Use exact matching names inside scenes.`;

    try {
      const data = await core.callGeminiJson(prompt);
      if (!data || !Array.isArray(data.scenes) || !data.scenes.length) {
        throw new Error("स्क्रिप्ट में सीन लिस्ट नहीं मिली।");
      }

      core.state.storyTitle = String(data.title || topic);
      core.state.researchSummary = String(data.researchSummary || "");
      core.state.demandBgs = Array.isArray(data.backgrounds) ? data.backgrounds : [];
      core.state.demandChars = Array.isArray(data.characters) ? data.characters : [];

      core.state.scenes = data.scenes.map((sc, idx) => {
        const bgId = findCatalogIdByName(sc.bgName, true) || DEMO_BGS[idx % DEMO_BGS.length].id;
        const c1Id = sc.char1Name ? findCatalogIdByName(sc.char1Name, false) || DEMO_CHARS[idx % DEMO_CHARS.length].id : "";
        const c2Id = sc.char2Name ? findCatalogIdByName(sc.char2Name, false) || "" : "";
        return {
          pattern: PATTERNS.includes(sc.pattern) ? sc.pattern : "wide",
          camera: CAMERAS.includes(sc.camera) ? sc.camera : "zoom_in",
          effect: EFFECTS.includes(sc.effect) ? sc.effect : "none",
          transition: TRANSITIONS.includes(sc.transition) ? sc.transition : "fade",
          duration: Math.max(2, Math.min(18, Number(sc.duration || 5))),
          bgRef: bgId,
          char1Ref: c1Id,
          char2Ref: c2Id,
          badgeTop: String(sc.badgeTop || ""),
          badgeSub: String(sc.badgeSub || ""),
          timerFrom: String(sc.timerFrom || ""),
          timerTo: String(sc.timerTo || ""),
          narration: String(sc.narration || ""),
        };
      });

      core.state.activeSceneIdx = 0;
      currentLocalTime = 2;
      showResearchBox(core.state.researchSummary);
      renderDemandLists();
      refreshAllSelectors();
      renderFrame(currentLocalTime);
      core.toast(`✓ ${core.state.scenes.length} सीन + 2 डिमांड लिस्ट तैयार हो गईं!`);
    } catch (e) {
      core.toast(`Script Error: ${e.message}`, 4800);
    } finally {
      btn.disabled = false;
      btn.textContent = "✨ स्क्रिप्ट + 2 लिस्ट बनाओ";
    }
  }

  function initSceneStudio() {
    canvas = el("sceneCanvas");
    ctx = canvas ? canvas.getContext("2d") : null;

    el("btnGenScript").addEventListener("click", generateScriptWithGemini);
    el("btnLoadDemoRescue").addEventListener("click", () => loadDemoRescue(true));
    el("btnLoadDemoBarbarik").addEventListener("click", loadDemoBarbarik);

    bindEditorControls();
    loadDemoRescue(false);
  }

  window.SceneStudio = {
    renderDemandLists,
    refreshAllSelectors,
    renderFrame: () => renderFrame(currentLocalTime),
  };

  document.addEventListener("DOMContentLoaded", initSceneStudio);
})();
