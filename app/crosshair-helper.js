// Crosshair position helper:
// 1) Peripheral head-level bracket flanking the crosshair (shows where head height is
//    on the wall/angle you're aiming at, turning green when level, amber when slightly off,
//    red when aiming at floor/sky/body).
// 2) Live crosshair placement meter (lightweight canvas HUD matching shooting-error.js)
//    with rolling head-height error trace and live round head-level %.
//
// Data comes from OkAdunfX.js (patched in main.js) calling window.__aimCrosshairPos(sample)
// at up to 60 Hz only while enabled and in an active round.
// Turned on in Settings > Video > Stats (saved in localStorage as "es-crosshair-helper").
(() => {
  if (window.__aimCrosshairHelper) return;
  window.__aimCrosshairHelper = true;

  const MODE_STORAGE_KEY = "es-crosshair-helper"; // "off" | "bracket" | "meter" | "both"
  const STRICT_STORAGE_KEY = "es-ch-strictness";  // "relaxed" | "normal" | "strict"
  const DEADZONE_STORAGE_KEY = "es-ch-deadzone";  // "off" | "on"
  const AUDIO_STORAGE_KEY = "es-ch-audio";        // "off" | "on"
  const SHOT_GRAPH_KEY = "es-shot-graph";
  const VALID_MODES = new Set(["off", "bracket", "meter", "both"]);
  const STRICT_PROFILES = {
    relaxed: { okM: 0.30, okDeg: 1.8, warnDeg: 8, bandDeg: 2.0 },
    normal:  { okM: 0.20, okDeg: 1.2, warnDeg: 6, bandDeg: 1.5 },
    strict:  { okM: 0.11, okDeg: 0.75, warnDeg: 4, bandDeg: 0.85 },
  };

  const readKey = (k, fallback) => { try { return localStorage.getItem(k) || fallback; } catch { return fallback; } };
  const writeKey = (k, val) => { try { localStorage.setItem(k, val); } catch {} sync(); };

  const mode = () => {
    const value = readKey(MODE_STORAGE_KEY, "off");
    return VALID_MODES.has(value) ? value : "off";
  };
  const setMode = (next) => writeKey(MODE_STORAGE_KEY, next);
  const strictness = () => {
    const value = readKey(STRICT_STORAGE_KEY, "normal");
    return STRICT_PROFILES[value] ? value : "normal";
  };
  const strictProfile = () => STRICT_PROFILES[strictness()];
  const deadzoneOn = () => readKey(DEADZONE_STORAGE_KEY, "off") === "on";
  const audioOn = () => readKey(AUDIO_STORAGE_KEY, "off") === "on";
  const wantBracket = (m) => m === "bracket" || m === "both";
  const wantMeter = (m) => m === "meter" || m === "both";

  // ---------- styles (peripheral bracket) ----------
  const style = document.createElement("style");
  style.textContent = `
.es-ch-bracket{position:fixed;left:50%;top:50%;width:0;height:0;pointer-events:none;z-index:2147482999;display:none}
.es-ch-bracket.is-on{display:block}
.es-ch-ref-l,.es-ch-ref-r{position:absolute;top:-1px;width:3px;height:2px;background:rgba(255,255,255,.42);box-shadow:0 0 0 1px rgba(0,0,0,.55)}
.es-ch-ref-l{right:18px}
.es-ch-ref-r{left:18px}
.es-ch-ticks{position:absolute;left:0;top:0;width:0;height:0;will-change:transform}
.es-ch-tick-l,.es-ch-tick-r{position:absolute;top:-1px;width:10px;height:2px;background:#fbbf24;box-shadow:0 0 0 1px rgba(0,0,0,.7);transition:background-color .08s linear}
.es-ch-tick-l{right:23px}
.es-ch-tick-r{left:23px}
.es-ch-bracket.is-ok .es-ch-tick-l,.es-ch-bracket.is-ok .es-ch-tick-r{background:#4ade80}
.es-ch-bracket.is-bad .es-ch-tick-l,.es-ch-bracket.is-bad .es-ch-tick-r{background:#ff4655}
.es-ch-dz{position:fixed;left:50%;top:calc(50% + 19px);width:6px;height:6px;margin-left:-3px;margin-top:-3px;transform:rotate(45deg);pointer-events:none;z-index:2147482999;display:none;background:rgba(251,191,36,.45);border:1px solid rgba(0,0,0,.75);transition:background-color .06s linear,box-shadow .08s ease-out,transform .08s ease-out}
.es-ch-dz.is-on{display:block}
.es-ch-dz.is-ready{background:#4ade80;box-shadow:0 0 6px rgba(74,222,128,.65)}
.es-ch-dz.is-flash{background:#86efac;box-shadow:0 0 11px rgba(74,222,128,.95);transform:rotate(45deg) scale(1.3)}
.es-ch-summary{position:fixed;right:24px;bottom:24px;z-index:2147483001;min-width:260px;padding:12px 14px;background:rgba(15,18,24,.92);border:1px solid rgba(255,255,255,.12);border-left:3px solid #4ade80;color:#eef1f6;font:600 12px/1.35 "Bahnschrift","Segoe UI",sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.55);display:none}
.es-ch-summary.is-on{display:block}
.es-ch-summary.is-warn{border-left-color:#fbbf24}
.es-ch-summary.is-bad{border-left-color:#ff4655}
.es-ch-summary-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}
.es-ch-summary-head b{font:800 13px/1 "Bahnschrift","Segoe UI",sans-serif;font-stretch:75%;text-transform:uppercase;letter-spacing:.08em;color:#fff}
.es-ch-summary-head button{background:none;border:none;color:#9aa3b2;cursor:pointer;font-size:13px;line-height:1;padding:2px 4px}
.es-ch-summary-head button:hover{color:#fff}
.es-ch-summary-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.es-ch-stat span{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.07em;color:#8f99a8}
.es-ch-stat strong{display:block;font:800 19px/1.15 "Bahnschrift","Segoe UI",sans-serif;font-stretch:75%;font-variant-numeric:tabular-nums;margin-top:2px}
.es-ch-summary-bias{margin-top:8px;padding-top:7px;border-top:1px solid rgba(255,255,255,.08);font-size:11px;color:#c9ced6}`;
  document.head.appendChild(style);

  // ---------- peripheral bracket state ----------
  const MAX_BRACKET_PX = 38;
  const WARN_DEG = 6;
  let bracketEl = null, ticksEl = null;
  let smoothPx = null, lastPxKey = "", lastTone = "", bracketShown = false;

  function ensureBracket() {
    if (bracketEl && bracketEl.isConnected) return;
    bracketEl = document.createElement("div");
    bracketEl.className = "es-ch-bracket";
    bracketEl.innerHTML =
      '<i class="es-ch-ref-l"></i><i class="es-ch-ref-r"></i>' +
      '<div class="es-ch-ticks"><u class="es-ch-tick-l"></u><u class="es-ch-tick-r"></u></div>';
    ticksEl = bracketEl.querySelector(".es-ch-ticks");
    document.body.appendChild(bracketEl);
    lastPxKey = "";
    lastTone = "";
    bracketShown = false;
  }

  function hideBracket() {
    if (!bracketEl || !bracketShown) return;
    bracketEl.className = "es-ch-bracket";
    bracketShown = false;
    lastTone = "";
    lastPxKey = "";
    smoothPx = null;
  }

  function classifyTone(sample) {
    if (sample.surface === "floor" || sample.surface === "sky") return "bad";
    const prof = strictProfile();
    const absM = Number.isFinite(sample.deltaM) ? Math.abs(sample.deltaM) : 99;
    const absDeg = Number.isFinite(sample.deg) ? Math.abs(sample.deg) : 99;
    if (strictness() === "normal") {
      if (sample.state === "ok" && sample.surface === "wall") return "ok";
    } else if (sample.surface === "wall" && (absM <= prof.okM || absDeg <= prof.okDeg)) {
      return "ok";
    }
    return absDeg >= prof.warnDeg ? "bad" : "warn";
  }

  // ---------- counter-strafe deadzone pip ----------
  const DEADZONE_SPEED = 1.55; // m/s (VALORANT ~30% run speed accurate window)
  let dzEl = null, dzShown = false, dzState = "", dzWasMoving = false, dzFlashTimer = 0;

  function ensureDz() {
    if (dzEl && dzEl.isConnected) return;
    dzEl = document.createElement("div");
    dzEl.className = "es-ch-dz";
    document.body.appendChild(dzEl);
    dzShown = false;
    dzState = "";
  }

  function hideDz() {
    if (!dzEl || !dzShown) return;
    dzEl.className = "es-ch-dz";
    dzShown = false;
    dzState = "";
    dzWasMoving = false;
  }

  function updateDz(sample) {
    ensureDz();
    const speed = typeof sample.spd === "number" ? sample.spd : 0;
    const grounded = sample.grd !== false;
    const ready = grounded && speed <= DEADZONE_SPEED;
    const moving = !grounded || speed > DEADZONE_SPEED;
    if (ready && dzWasMoving) {
      dzWasMoving = false;
      dzEl.className = "es-ch-dz is-on is-flash";
      dzShown = true;
      dzState = "flash";
      if (dzFlashTimer) clearTimeout(dzFlashTimer);
      dzFlashTimer = setTimeout(() => {
        dzFlashTimer = 0;
        if (dzEl && dzShown && dzState === "flash") {
          dzEl.className = "es-ch-dz is-on is-ready";
          dzState = "ready";
        }
      }, 110);
      return;
    }
    if (moving) dzWasMoving = true;
    const nextState = ready ? "ready" : "move";
    if (!dzShown || (dzState !== nextState && dzState !== "flash")) {
      dzEl.className = ready ? "es-ch-dz is-on is-ready" : "es-ch-dz is-on";
      dzShown = true;
      dzState = nextState;
    }
  }

  // ---------- subtle Web Audio cues ----------
  let audioCtx = null, lastCueMs = 0;
  function playCue(kind) {
    if (!audioOn()) return;
    const now = performance.now();
    if (now - lastCueMs < 120) return;
    lastCueMs = now;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      if (kind === "move") {
        // Low downward blip for firing while moving
        osc.frequency.setValueAtTime(190, t);
        osc.frequency.exponentialRampToValueAtTime(125, t + 0.055);
      } else {
        // Soft mid-low tap for firing off head height
        osc.frequency.setValueAtTime(280, t);
        osc.frequency.exponentialRampToValueAtTime(220, t + 0.045);
      }
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.065);
    } catch {}
  }

  function updateBracket(sample) {
    ensureBracket();
    let rawPx = 0;
    if (typeof sample.ndcY === "number" && Number.isFinite(sample.ndcY)) {
      rawPx = -sample.ndcY * (window.innerHeight * 0.5);
    } else if (typeof sample.deg === "number" && Number.isFinite(sample.deg)) {
      rawPx = (sample.deg / 12) * MAX_BRACKET_PX;
    }
    rawPx = Math.max(-MAX_BRACKET_PX, Math.min(MAX_BRACKET_PX, rawPx));
    smoothPx = smoothPx === null ? rawPx : smoothPx + (rawPx - smoothPx) * 0.35;

    const tone = classifyTone(sample);
    if (!bracketShown || tone !== lastTone) {
      bracketEl.className = `es-ch-bracket is-on is-${tone}`;
      bracketShown = true;
      lastTone = tone;
    }
    const pxKey = smoothPx.toFixed(1);
    if (pxKey !== lastPxKey) {
      lastPxKey = pxKey;
      ticksEl.style.transform = `translate3d(0,${pxKey}px,0)`;
    }
  }

  // ---------- placement meter canvas state ----------
  const MAX_SAMPLES = 90; // 4.5 s at 20 Hz
  const SAMPLE_INTERVAL_MS = 50;
  const DEG_RANGE = 12; // +/- 12 deg full plot height
  const OK_BAND_DEG = 1.5;
  const TITLE_HEIGHT = 15;
  const PLOT_WIDTH = 128;
  const PLOT_HEIGHT = 36;
  const READOUT_WIDTH = 48;
  const CANVAS_WIDTH = PLOT_WIDTH + READOUT_WIDTH;
  const CANVAS_HEIGHT = TITLE_HEIGHT + PLOT_HEIGHT + 2;

  const COLOR_OK = "#4ade80";
  const COLOR_WARN = "#fbbf24";
  const COLOR_BAD = "#ff4655";

  const degBuf = new Float32Array(MAX_SAMPLES);
  const toneBuf = new Uint8Array(MAX_SAMPLES); // 0 = ok, 1 = warn, 2 = bad
  const STILL_ERROR_DEG = 0.01;
  let sampleCount = 0, nextSlot = 0;
  let okTotal = 0, validTotal = 0, degSum = 0;
  let shotsTotal = 0, cleanStrafeShots = 0, headLevelShots = 0;
  let lastSampleMs = 0;
  let latestSample = null;
  let lastRoundSummary = null;
  let summaryEl = null, summaryDismissed = false;
  let canvas = null, ctx = null, repaintQueued = false;

  function resetMeter() {
    sampleCount = 0;
    nextSlot = 0;
    okTotal = 0;
    validTotal = 0;
    degSum = 0;
    shotsTotal = 0;
    cleanStrafeShots = 0;
    headLevelShots = 0;
    lastSampleMs = 0;
    latestSample = null;
    summaryDismissed = false;
    hideSummary();
  }

  function snapshotSummary() {
    if (validTotal < 5 && shotsTotal === 0) return;
    lastRoundSummary = {
      headPct: validTotal > 0 ? Math.round((okTotal / validTotal) * 100) : null,
      avgDeg: validTotal > 0 ? degSum / validTotal : null,
      shotsTotal,
      preShotPct: shotsTotal > 0 ? Math.round((headLevelShots / shotsTotal) * 100) : null,
      strafePct: shotsTotal > 0 ? Math.round((cleanStrafeShots / shotsTotal) * 100) : null,
    };
  }

  function pctColorHex(pct) {
    return pct === null ? "#9aa3b2" : pct >= 75 ? COLOR_OK : pct >= 50 ? COLOR_WARN : COLOR_BAD;
  }

  function hideSummary() {
    if (summaryEl) summaryEl.className = "es-ch-summary";
  }

  function renderSummary() {
    if (!lastRoundSummary || summaryDismissed || mode() === "off") {
      hideSummary();
      return;
    }
    const onResults = !!document.querySelector(".al-mf.is-result, .al-result-modal");
    if (!onResults) {
      hideSummary();
      return;
    }
    if (!summaryEl || !summaryEl.isConnected) {
      summaryEl = document.createElement("aside");
      summaryEl.className = "es-ch-summary";
      summaryEl.innerHTML =
        '<div class="es-ch-summary-head"><b>Crosshair Placement</b><button type="button" aria-label="Dismiss">✕</button></div>' +
        '<div class="es-ch-summary-grid"></div>' +
        '<div class="es-ch-summary-bias"></div>';
      summaryEl.querySelector("button").addEventListener("click", () => {
        summaryDismissed = true;
        hideSummary();
      });
      document.body.appendChild(summaryEl);
    }
    const s = lastRoundSummary;
    const toneClass = s.headPct === null ? "" : s.headPct >= 75 ? "" : s.headPct >= 50 ? " is-warn" : " is-bad";
    summaryEl.className = "es-ch-summary is-on" + toneClass;
    const grid = summaryEl.querySelector(".es-ch-summary-grid");
    const fmt = (v) => (v === null ? "--" : `${v}%`);
    grid.innerHTML =
      `<div class="es-ch-stat"><span>Head Level</span><strong style="color:${pctColorHex(s.headPct)}">${fmt(s.headPct)}</strong></div>` +
      `<div class="es-ch-stat"><span>On-Shot Head</span><strong style="color:${pctColorHex(s.preShotPct)}">${fmt(s.preShotPct)}</strong></div>` +
      `<div class="es-ch-stat"><span>Clean Strafe</span><strong style="color:${pctColorHex(s.strafePct)}">${fmt(s.strafePct)}</strong></div>`;
    const biasEl = summaryEl.querySelector(".es-ch-summary-bias");
    if (s.avgDeg === null) {
      biasEl.textContent = `${s.shotsTotal} shots tracked`;
    } else if (Math.abs(s.avgDeg) < 0.35) {
      biasEl.textContent = `Vertical bias: centered (${s.avgDeg >= 0 ? "+" : ""}${s.avgDeg.toFixed(1)}°) · ${s.shotsTotal} shots`;
    } else {
      const dir = s.avgDeg > 0 ? "high" : "low";
      biasEl.textContent = `Vertical bias: avg ${s.avgDeg > 0 ? "+" : ""}${s.avgDeg.toFixed(1)}° ${dir} · ${s.shotsTotal} shots`;
    }
  }

  function wrapShotHook() {
    const orig = window.__aimShot;
    if (orig && orig.__chWrapped) return;
    const wrapped = (shot) => {
      if (inRound && mode() !== "off" && shot && typeof shot.spreadDeg === "number") {
        const totalError = Math.max(0, shot.spreadDeg);
        const firingError = Math.min(totalError, typeof shot.firingDeg === "number" ? Math.max(0, shot.firingDeg) : totalError);
        const moveError = totalError - firingError;
        shotsTotal++;
        const cleanStrafe = moveError <= STILL_ERROR_DEG;
        const onHead = !!(latestSample && classifyTone(latestSample) === "ok");
        if (cleanStrafe) cleanStrafeShots++;
        if (onHead) headLevelShots++;
        if (!cleanStrafe) playCue("move");
        else if (latestSample && !onHead) playCue("offhead");
        if (wantMeter(mode())) queueRepaint();
      }
      return orig ? orig(shot) : undefined;
    };
    wrapped.__chWrapped = true;
    window.__aimShot = wrapped;
  }

  function ensureCanvas() {
    if (canvas && canvas.isConnected) return;
    canvas = document.createElement("canvas");
    canvas.className = "es-ch-meter";
    document.body.appendChild(canvas);
    ctx = canvas.getContext("2d");
  }

  function positionCanvas() {
    if (!canvas) return;
    let shotOn = false;
    try { shotOn = (localStorage.getItem(SHOT_GRAPH_KEY) || "off") !== "off"; } catch {}
    canvas.style.top = shotOn ? "184px" : "120px";
  }

  function queueRepaint() {
    if (repaintQueued || !canvas || canvas.style.display === "none") return;
    repaintQueued = true;
    // Timer instead of requestAnimationFrame to avoid adding frame latency during a round.
    setTimeout(() => { repaintQueued = false; paintMeter(); }, 33);
  }

  function drawLabel(text, x, y, color, align) {
    ctx.textAlign = align;
    ctx.fillStyle = "rgba(0,0,0,.85)";
    ctx.fillText(text, x + 1, y + 1);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function toneColor(code) {
    return code === 0 ? COLOR_OK : code === 1 ? COLOR_WARN : COLOR_BAD;
  }

  function paintMeter() {
    if (!canvas || !ctx) return;
    positionCanvas();
    const dpr = window.devicePixelRatio || 1;
    const wPx = Math.round(CANVAS_WIDTH * dpr);
    const hPx = Math.round(CANVAS_HEIGHT * dpr);
    if (canvas.width !== wPx || canvas.height !== hPx) {
      canvas.width = wPx;
      canvas.height = hPx;
      canvas.style.width = CANVAS_WIDTH + "px";
      canvas.style.height = CANVAS_HEIGHT + "px";
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Header: title + live head-level % (and clean counter-strafe % once shots are fired)
    ctx.font = "700 11px Bahnschrift, Segoe UI, sans-serif";
    drawLabel("Crosshair Pos", 0, 10, "#fff", "left");
    if (validTotal > 0) {
      const pct = Math.round((okTotal / validTotal) * 100);
      drawLabel(`${pct}%`, PLOT_WIDTH, 10, pctColorHex(pct), "right");
    } else {
      drawLabel("--%", PLOT_WIDTH, 10, "#9aa3b2", "right");
    }
    if (shotsTotal > 0) {
      const csPct = Math.round((cleanStrafeShots / shotsTotal) * 100);
      ctx.font = "700 9px Bahnschrift, Segoe UI, sans-serif";
      drawLabel(`CS ${csPct}%`, PLOT_WIDTH + 5, 10, pctColorHex(csPct), "left");
    }

    // Plot frame
    const plotTop = TITLE_HEIGHT;
    const midY = plotTop + PLOT_HEIGHT * 0.5;
    ctx.fillStyle = "rgba(0,0,0,.38)";
    ctx.fillRect(0, plotTop, PLOT_WIDTH, PLOT_HEIGHT);

    // Green head-level target band around 0 deg (matches current strictness)
    const bandHalf = (strictProfile().bandDeg / DEG_RANGE) * (PLOT_HEIGHT * 0.5);
    ctx.fillStyle = "rgba(74,222,128,.13)";
    ctx.fillRect(1, midY - bandHalf, PLOT_WIDTH - 2, bandHalf * 2);

    // Center horizon line
    ctx.fillStyle = "rgba(74,222,128,.5)";
    ctx.fillRect(1, Math.round(midY), PLOT_WIDTH - 2, 1);

    // Border
    ctx.strokeStyle = "rgba(255,255,255,.22)";
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, plotTop + 0.5, PLOT_WIDTH - 1, PLOT_HEIGHT - 1);

    // Rolling error trace (newest on the right)
    if (sampleCount > 1) {
      const innerW = PLOT_WIDTH - 4;
      const halfH = (PLOT_HEIGHT - 4) * 0.5;
      const stepX = innerW / (MAX_SAMPLES - 1);
      ctx.lineWidth = 1.5;
      for (let i = 1; i < sampleCount; i++) {
        const s0 = (nextSlot - sampleCount + i - 1 + MAX_SAMPLES) % MAX_SAMPLES;
        const s1 = (nextSlot - sampleCount + i + MAX_SAMPLES) % MAX_SAMPLES;
        const x0 = 2 + (MAX_SAMPLES - sampleCount + i - 1) * stepX;
        const x1 = 2 + (MAX_SAMPLES - sampleCount + i) * stepX;
        // Positive deg = aiming above head height -> plotted above center line
        const y0 = midY - Math.max(-1, Math.min(1, degBuf[s0] / DEG_RANGE)) * halfH;
        const y1 = midY - Math.max(-1, Math.min(1, degBuf[s1] / DEG_RANGE)) * halfH;
        ctx.strokeStyle = toneColor(toneBuf[s1]);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }

    // Right-side live status readout
    const rx = PLOT_WIDTH + 5;
    ctx.font = "700 10px Bahnschrift, Segoe UI, sans-serif";
    if (!latestSample) {
      drawLabel("READY", rx, plotTop + 15, "#9aa3b2", "left");
    } else {
      const tone = classifyTone(latestSample);
      const color = tone === "ok" ? COLOR_OK : tone === "warn" ? COLOR_WARN : COLOR_BAD;
      let statusText = "LEVEL";
      if (latestSample.surface === "floor") statusText = "FLOOR";
      else if (latestSample.surface === "sky") statusText = "SKY";
      else if (tone !== "ok") statusText = latestSample.deg > 0 ? "HIGH" : "LOW";
      drawLabel(statusText, rx, plotTop + 14, color, "left");

      const degVal = Number.isFinite(latestSample.deg) ? latestSample.deg : 0;
      const sign = degVal > 0.05 ? "+" : "";
      drawLabel(`${sign}${degVal.toFixed(1)}°`, rx, plotTop + 28, "#d6d9df", "left");
    }
  }

  // ---------- live data receiver ----------
  let inRound = false;
  let lastRoundTime = -1;

  window.__aimCrosshairPos = (sample) => {
    const currentMode = mode();
    const wantDz = deadzoneOn();
    if (!sample || !sample.active || (currentMode === "off" && !wantDz) || !inRound) {
      hideBracket();
      hideDz();
      if (sample && sample.phase === "result") {
        snapshotSummary();
        lastRoundTime = -1;
        renderSummary();
      }
      return;
    }
    // Detect round restart (game clock jumped backwards or returning from result)
    if (typeof sample.t === "number" && (lastRoundTime < 0 && (validTotal > 0 || shotsTotal > 0) || (lastRoundTime >= 0 && sample.t < lastRoundTime - 0.5))) {
      resetMeter();
    }
    if (typeof sample.t === "number") lastRoundTime = sample.t;
    hideSummary();

    if (wantDz) updateDz(sample);
    else hideDz();

    if (currentMode === "off") {
      hideBracket();
      return;
    }

    if (wantBracket(currentMode)) updateBracket(sample);
    else hideBracket();

    latestSample = sample;
    const now = performance.now();
    if (now - lastSampleMs >= SAMPLE_INTERVAL_MS) {
      lastSampleMs = now;
      const tone = classifyTone(sample);
      const toneCode = tone === "ok" ? 0 : tone === "warn" ? 1 : 2;
      const degVal = Number.isFinite(sample.deg) ? sample.deg : (sample.surface === "floor" ? -DEG_RANGE : DEG_RANGE);
      const clampedDeg = Math.max(-DEG_RANGE, Math.min(DEG_RANGE, degVal));
      degBuf[nextSlot] = clampedDeg;
      toneBuf[nextSlot] = toneCode;
      nextSlot = (nextSlot + 1) % MAX_SAMPLES;
      if (sampleCount < MAX_SAMPLES) sampleCount++;
      if (sample.alive !== false && !sample.near) {
        validTotal++;
        degSum += clampedDeg;
        if (toneCode === 0) okTotal++;
      }
      if (wantMeter(currentMode)) queueRepaint();
    }
  };

  // ---------- round visibility & settings UI ----------
  let shownMode = "";
  function sync() {
    wrapShotHook();
    const round = !!document.querySelector(".al-aimlab-root");
    if (round !== inRound) {
      inRound = round;
      lastRoundTime = -1;
      lastRoundSummary = null;
      resetMeter();
      hideBracket();
      hideDz();
      shownMode = "";
    }
    const currentMode = round ? mode() : "off";
    if (!wantBracket(currentMode)) hideBracket();
    if (!round || !deadzoneOn()) hideDz();
    if (wantMeter(currentMode)) {
      ensureCanvas();
      canvas.style.display = "";
      positionCanvas();
    } else if (canvas) {
      canvas.style.display = "none";
    }
    if (currentMode !== shownMode) {
      shownMode = currentMode;
      if (wantMeter(currentMode)) paintMeter();
    }
    renderSummary();
    addSetting();
  }

  // Settings > Video > Stats: right below Shooting error graph (or Performance overlay).
  function makeSegRow(cls, title, desc, options, getVal, setVal) {
    const row = document.createElement("div");
    row.className = `hall-field es-shotgraph-setting ${cls}`;
    row.innerHTML =
      `<span class="hall-field-text"><b>${title}</b><small>${desc}</small></span>` +
      '<div class="es-shotgraph-seg" role="radiogroup"></div>';
    const buttonGroup = row.querySelector(".es-shotgraph-seg");
    const markSelected = () => {
      const cur = getVal();
      for (const button of buttonGroup.children) {
        const isSelected = button.dataset.value === cur;
        button.classList.toggle("is-on", isSelected);
        button.setAttribute("aria-checked", String(isSelected));
      }
    };
    for (const [value, label] of options) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("role", "radio");
      button.dataset.value = value;
      button.addEventListener("click", () => {
        setVal(value);
        markSelected();
      });
      buttonGroup.appendChild(button);
    }
    markSelected();
    return row;
  }

  function addSetting() {
    const perfAnchor = document.querySelector('[data-setting="showPerformance"]');
    if (!perfAnchor || perfAnchor.parentElement.querySelector(".es-ch-helper-setting")) return;
    const anchor = perfAnchor.parentElement.querySelector(".es-shotgraph-setting") || perfAnchor;
    const mainRow = makeSegRow(
      "es-ch-helper-setting",
      "Crosshair position helper",
      "Head-level horizon bracket around your crosshair, live placement % meter, and end-of-round breakdown.",
      [["off", "Off"], ["bracket", "Bracket"], ["meter", "Meter"], ["both", "Both"]],
      mode,
      setMode
    );
    const strictRow = makeSegRow(
      "es-ch-strict-setting",
      "Placement strictness",
      "How tight the green head-height window is for the bracket, meter, and round %.",
      [["relaxed", "Relaxed"], ["normal", "Normal"], ["strict", "Strict"]],
      strictness,
      (v) => { writeKey(STRICT_STORAGE_KEY, v); if (wantMeter(mode())) paintMeter(); }
    );
    const dzRow = makeSegRow(
      "es-ch-dz-setting",
      "Counter-strafe deadzone pip",
      "Tiny diamond under your crosshair that flashes green the instant you stop into the accurate deadzone.",
      [["off", "Off"], ["on", "On"]],
      () => (deadzoneOn() ? "on" : "off"),
      (v) => writeKey(DEADZONE_STORAGE_KEY, v)
    );
    const audioRow = makeSegRow(
      "es-ch-audio-setting",
      "Placement audio cues",
      "Subtle low blip when you fire while moving or off head height.",
      [["off", "Off"], ["on", "On"]],
      () => (audioOn() ? "on" : "off"),
      (v) => writeKey(AUDIO_STORAGE_KEY, v)
    );
    anchor.after(mainRow, strictRow, dzRow, audioRow);
  }

  setInterval(sync, 500);
  sync();
})();
