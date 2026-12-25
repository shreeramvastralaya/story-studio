import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import os from "node:os";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const repoRoot = process.cwd();
const jobId = String(process.env.JOB_ID || "").trim();

if (!/^[a-zA-Z0-9_-]{3,64}$/.test(jobId)) {
  throw new Error(`Invalid JOB_ID: "${jobId}"`);
}

const appDir = path.join(repoRoot, "app");
const jobDir = path.join(repoRoot, "renders", "jobs", jobId);
const outDir = path.join(repoRoot, "renders", "output");
const resultPath = path.join(jobDir, "result.json");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
};

function writeResult(obj) {
  fs.mkdirSync(jobDir, { recursive: true });
  fs.writeFileSync(resultPath, JSON.stringify(obj, null, 2), "utf8");
}

function safeFileName(raw) {
  const s = String(raw || "").trim();
  if (!s || s.includes("/") || s.includes("\\") || s.includes("..")) return "";
  return s;
}

function runCmd(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let errBuf = "";
    p.stderr.on("data", (d) => {
      errBuf = (errBuf + d.toString()).slice(-1800);
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} failed (${code}): ${errBuf.trim()}`));
    });
  });
}

function serveSafeFile(res, baseDir, relPath) {
  const resolved = path.resolve(baseDir, relPath);
  if (!resolved.startsWith(baseDir + path.sep) && resolved !== baseDir) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(resolved).pipe(res);
}

function startLocalServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url || "/", "http://127.0.0.1");
        const pathname = decodeURIComponent(u.pathname);

        if (pathname === "/app/03-scene.js") {
          const scenePath = path.join(appDir, "03-scene.js");
          const raw = fs.readFileSync(scenePath, "utf8");
          const patched = raw.replace(
            /renderFrame:\s*\(\)\s*=>\s*renderFrame\(currentLocalTime\)/,
            'renderFrame: (t) => { if (typeof t === "number") currentLocalTime = t; renderFrame(currentLocalTime); }, setPlayMode: (m) => { playMode = m; }'
          );
          if (!patched.includes("setPlayMode")) {
            res.writeHead(500);
            res.end("03-scene.js patch hook not found");
            return;
          }
          res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
          res.end(patched);
          return;
        }

        if (pathname === "/app/04-audio.js" || pathname === "/app/05-export.js") {
          res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
          res.end("");
          return;
        }

        if (pathname.startsWith("/app/")) {
          const rel = pathname.slice("/app/".length) || "index.html";
          serveSafeFile(res, appDir, rel);
          return;
        }

        if (pathname.startsWith("/__job__/")) {
          serveSafeFile(res, jobDir, pathname.slice("/__job__/".length));
          return;
        }

        if (pathname.startsWith("/__repo__/")) {
          serveSafeFile(res, repoRoot, pathname.slice("/__repo__/".length));
          return;
        }

        res.writeHead(404);
        res.end("Not found");
      } catch (e) {
        res.writeHead(500);
        res.end(String(e.message || e));
      }
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function buildSceneAudio(scene, idx, sceneDur, workDir) {
  const outWav = path.join(workDir, `scene_${String(idx).padStart(3, "0")}.wav`);
  const voiceName = safeFileName(scene.voiceFile);
  const sfxName = safeFileName(scene.sfxFile);
  const voicePath = voiceName ? path.join(jobDir, voiceName) : "";
  const sfxPath = sfxName ? path.join(jobDir, sfxName) : "";
  const hasVoice = Boolean(voicePath && fs.existsSync(voicePath));
  const hasSfx = Boolean(sfxPath && fs.existsSync(sfxPath));
  const d = sceneDur.toFixed(4);

  if (hasVoice && hasSfx) {
    const filter = `[0:a]aresample=44100,aformat=channel_layouts=stereo,apad,atrim=0:${d},asetpts=PTS-STARTPTS[v];[1:a]aresample=44100,aformat=channel_layouts=stereo,apad,atrim=0:${d},asetpts=PTS-STARTPTS[s];[v][s]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[out]`;
    await runCmd("ffmpeg", [
      "-y", "-i", voicePath, "-i", sfxPath,
      "-filter_complex", filter,
      "-map", "[out]", "-t", d,
      "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2", outWav,
    ]);
    return outWav;
  }

  if (hasVoice || hasSfx) {
    const src = hasVoice ? voicePath : sfxPath;
    await runCmd("ffmpeg", [
      "-y", "-i", src,
      "-af", `aresample=44100,aformat=channel_layouts=stereo,apad,atrim=0:${d},asetpts=PTS-STARTPTS`,
      "-t", d, "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2", outWav,
    ]);
    return outWav;
  }

  await runCmd("ffmpeg", [
    "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
    "-t", d, "-c:a", "pcm_s16le", outWav,
  ]);
  return outWav;
}

function loadCatalogMap() {
  const map = {};
  const catPath = path.join(repoRoot, "library", "catalog.json");
  if (!fs.existsSync(catPath)) return map;
  try {
    const cat = JSON.parse(fs.readFileSync(catPath, "utf8"));
    for (const item of cat.items || []) {
      if (item && item.id && item.path) map[item.id] = item.path;
    }
  } catch {}
  return map;
}

function resolveAssetUrl(refId, jobAssets, catalogMap) {
  if (!refId || refId.startsWith("demo:")) return null;
  const relCandidate = (jobAssets && jobAssets[refId]) || catalogMap[refId] || "";
  if (!relCandidate || relCandidate.includes("..")) return null;
  const fullRepoPath = path.resolve(repoRoot, relCandidate);
  if (fullRepoPath.startsWith(repoRoot + path.sep) && fs.existsSync(fullRepoPath)) {
    return "/__repo__/" + relCandidate.split("/").map(encodeURIComponent).join("/");
  }
  const jobFile = safeFileName(relCandidate);
  if (jobFile && fs.existsSync(path.join(jobDir, jobFile))) {
    return "/__job__/" + encodeURIComponent(jobFile);
  }
  return null;
}

async function main() {
  const jobJsonPath = path.join(jobDir, "job.json");
  if (!fs.existsSync(jobJsonPath)) {
    throw new Error(`job.json not found at ${jobJsonPath}`);
  }

  const job = JSON.parse(fs.readFileSync(jobJsonPath, "utf8"));
  const rawScenes = Array.isArray(job.scenes) ? job.scenes : [];
  if (!rawScenes.length) {
    throw new Error("No scenes found in job.json");
  }

  const fps = Math.max(15, Math.min(30, Number(job.fps || 24)));
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "story-render-"));
  let server = null;
  let browser = null;

  try {
    fs.mkdirSync(outDir, { recursive: true });

    const plan = rawScenes.map((sc) => {
      const durReq = Math.max(2, Math.min(30, Number(sc.duration || 5)));
      const frameCount = Math.max(1, Math.round(durReq * fps));
      const sceneDur = frameCount / fps;
      return {
        scene: { ...sc, duration: sceneDur },
        frameCount,
        sceneDur,
      };
    });

    const totalDuration = plan.reduce((acc, p) => acc + p.sceneDur, 0);
    const totalFrames = plan.reduce((acc, p) => acc + p.frameCount, 0);
    console.log(`Rendering job ${jobId}: ${plan.length} scenes, ${totalFrames} frames (${totalDuration.toFixed(2)}s @ ${fps}fps)`);

    // 1. Build synchronized per-scene audio and concat
    const wavFiles = [];
    for (let i = 0; i < plan.length; i++) {
      wavFiles.push(await buildSceneAudio(plan[i].scene, i, plan[i].sceneDur, workDir));
    }
    const concatPath = path.join(workDir, "concat.txt");
    fs.writeFileSync(
      concatPath,
      wavFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n",
      "utf8"
    );
    const fullAudioPath = path.join(workDir, "full_audio.wav");
    await runCmd("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-c", "copy", fullAudioPath]);

    // 2. Start local server serving app/ and job/library assets
    const srv = await startLocalServer();
    server = srv.server;
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    // 3. Load Playwright from PLAYWRIGHT_DIR
    const pwDir = process.env.PLAYWRIGHT_DIR || "/tmp/renderer";
    const req = createRequire(path.join(pwDir, "package.json"));
    const { chromium } = req("playwright");

    browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
    });
    const page = await browser.newPage({ viewport: { width: 1200, height: 1400 } });
    await page.goto(`${baseUrl}/app/index.html`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForFunction(
      () => window.AppCore && window.SceneStudio && typeof window.SceneStudio.setPlayMode === "function" && document.getElementById("sceneCanvas"),
      { timeout: 25000 }
    );

    // Ensure Hindi Devanagari font is loaded before capturing frames
    await page.evaluate(async () => {
      if (document.fonts) {
        try {
          await document.fonts.load('700 30px "Noto Sans Devanagari"', "कहानी लंका दहन श्री कृष्ण");
          await document.fonts.load('800 54px "Noto Sans Devanagari"', "समय 12345");
          await document.fonts.ready;
        } catch {}
      }
    });

    // 4. Preload custom background/character/prop images into imgCache
    const catalogMap = loadCatalogMap();
    const jobAssets = job.assets || {};
    const seenIds = new Set();
    const assetsToLoad = [];
    for (const p of plan) {
      for (const refId of [p.scene.bgRef, p.scene.char1Ref, p.scene.char2Ref]) {
        if (!refId || refId.startsWith("demo:") || seenIds.has(refId)) continue;
        seenIds.add(refId);
        const url = resolveAssetUrl(refId, jobAssets, catalogMap);
        if (url) assetsToLoad.push({ id: refId, url });
      }
    }

    await page.evaluate(
      async ({ scenes, assets }) => {
        for (const a of assets) {
          await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.onload = () => {
              if (img.decode) {
                img.decode().catch(() => {}).finally(() => {
                  window.AppCore.state.imgCache.set(a.id, img);
                  resolve();
                });
              } else {
                window.AppCore.state.imgCache.set(a.id, img);
                resolve();
              }
            };
            img.onerror = () => resolve();
            img.src = a.url;
          });
        }

        const safeBox = document.getElementById("chkSafeZone");
        if (safeBox) safeBox.checked = false;

        window.AppCore.state.scenes = scenes;
        window.AppCore.state.activeSceneIdx = 0;

        const canvas = document.getElementById("sceneCanvas");
        canvas.width = 1080;
        canvas.height = 1920;
        window.SceneStudio.setPlayMode("scene");
      },
      { scenes: plan.map((p) => p.scene), assets: assetsToLoad }
    );

    // 5. Pipe rendered 1080x1920 JPEG frames directly into FFmpeg H.264
    const slug =
      String(job.title || jobId)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 42) || "story";
    const outFileName = `${slug}-${jobId}.mp4`;
    const outRelPath = `renders/output/${outFileName}`;
    const outMp4Path = path.join(outDir, outFileName);

    const ff = spawn(
      "ffmpeg",
      [
        "-y",
        "-f", "image2pipe",
        "-vcodec", "mjpeg",
        "-framerate", String(fps),
        "-i", "pipe:0",
        "-i", fullAudioPath,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-ar", "44100",
        "-ac", "2",
        "-shortest",
        "-movflags", "+faststart",
        outMp4Path,
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );

    let ffStderr = "";
    let ffExitCode = null;
    let ffError = null;
    const ffDone = new Promise((resolve, reject) => {
      ff.stderr.on("data", (d) => {
        ffStderr = (ffStderr + d.toString()).slice(-1800);
      });
      ff.on("error", (e) => {
        ffError = e;
        reject(e);
      });
      ff.on("close", (code) => {
        ffExitCode = code;
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg encode failed (${code}): ${ffStderr.trim()}`));
      });
    });

    const writeFrame = (buf) =>
      new Promise((resolve, reject) => {
        if (ffError) return reject(ffError);
        if (ffExitCode !== null) return reject(new Error(`FFmpeg exited early (${ffExitCode}): ${ffStderr.trim()}`));
        const ok = ff.stdin.write(buf);
        if (ok) resolve();
        else {
          const onDrain = () => { cleanup(); resolve(); };
          const onClose = () => { cleanup(); reject(new Error(`FFmpeg stdin closed: ${ffStderr.trim()}`)); };
          const onErr = (e) => { cleanup(); reject(e); };
          const cleanup = () => {
            ff.stdin.off("drain", onDrain);
            ff.stdin.off("close", onClose);
            ff.stdin.off("error", onErr);
          };
          ff.stdin.once("drain", onDrain);
          ff.stdin.once("close", onClose);
          ff.stdin.once("error", onErr);
        }
      });

    let doneFrames = 0;
    for (let si = 0; si < plan.length; si++) {
      const count = plan[si].frameCount;
      for (let fi = 0; fi < count; fi++) {
        const t = fi / fps;
        const b64 = await page.evaluate(
          ({ idx, timeSec }) => {
            window.AppCore.state.activeSceneIdx = idx;
            const canvas = document.getElementById("sceneCanvas");
            const ctx = canvas.getContext("2d");
            ctx.setTransform(1.5, 0, 0, 1.5, 0, 0);
            window.SceneStudio.renderFrame(timeSec);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
            return dataUrl.slice(dataUrl.indexOf(",") + 1);
          },
          { idx: si, timeSec: t }
        );
        await writeFrame(Buffer.from(b64, "base64"));
        doneFrames++;
        if (doneFrames % (fps * 3) === 0 || doneFrames === totalFrames) {
          console.log(`Progress: ${doneFrames}/${totalFrames} frames`);
        }
      }
    }

    ff.stdin.end();
    await ffDone;

    if (!fs.existsSync(outMp4Path)) {
      throw new Error("MP4 output file was not created.");
    }
    const stat = fs.statSync(outMp4Path);
    if (!stat.size) {
      throw new Error("MP4 output file is empty.");
    }

    writeResult({
      status: "done",
      jobId,
      title: String(job.title || jobId),
      videoPath: outRelPath,
      fileName: outFileName,
      sizeBytes: stat.size,
      durationSec: Number(totalDuration.toFixed(2)),
      fps,
      resolution: "1080x1920",
      finishedAt: new Date().toISOString(),
    });
    console.log(`Done: ${outRelPath} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) server.close();
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  try {
    writeResult({
      status: "failed",
      jobId,
      error: String((err && err.message) || err || "Unknown render error").slice(0, 600),
      finishedAt: new Date().toISOString(),
    });
  } catch {}
  process.exit(1);
});
