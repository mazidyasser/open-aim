// Match Duels Overlay: paste a Tracker.gg VALORANT match URL or Match ID, pick any of the 10
// players and any duel/fight from the match, preview it on the 2D minimap, and launch straight
// into the 3D fight. Works in the lobby and as an in-game overlay (hotkey F8) with Prev/Next.
(() => {
  if (window.__aimMatchDuelsOverlay) return;
  window.__aimMatchDuelsOverlay = true;

  const LS_MATCH = "md_last_match_v1";
  const LS_STATE = "md_state_v1";

  let coreMod = null;
  let mapDataMod = null;
  const mapCache = new Map(); // mapId -> { mapData, mini, img }

  const state = {
    open: false,
    match: null,
    playerPuuid: "",
    filter: "all",
    duelId: "",
    activeSession: false,
    options: {
      move: "strafe",
      startAt: "prefight",
      shoots: "gold",
      perspective: "player",
      weapon: "match",
      facing: "enemy",
      includeNearby: false,
      includeAllies: true,
      replayAbilities: true,
      realHp: true,
      enemyFlash: "off",
      addSmoke: false,
      countdown: true,
    },
    duels: [],
    loading: false,
    error: "",
    status: "Load a local .vrf replay, paste a Tracker.gg match URL, or click Sample.",
    hasApiKey: false,
    apiKeyMasked: "",
  };

  function savePersisted() {
    try {
      if (state.match) localStorage.setItem(LS_MATCH, JSON.stringify(state.match));
      localStorage.setItem(LS_STATE, JSON.stringify({
        playerPuuid: state.playerPuuid,
        filter: state.filter,
        duelId: state.duelId,
        activeSession: state.activeSession,
        options: state.options,
      }));
    } catch {}
  }

  function loadPersisted() {
    try {
      const m = JSON.parse(localStorage.getItem(LS_MATCH) || "null");
      if (m && Array.isArray(m.players) && Array.isArray(m.duels)) state.match = m;
      const s = JSON.parse(localStorage.getItem(LS_STATE) || "null");
      if (s) {
        if (s.playerPuuid) state.playerPuuid = s.playerPuuid;
        if (s.filter) state.filter = s.filter;
        if (s.duelId) state.duelId = s.duelId;
        if (typeof s.activeSession === "boolean") state.activeSession = s.activeSession;
        if (s.options) state.options = { ...state.options, ...s.options };
      }
    } catch {}
  }

  async function ensureModules() {
    if (!coreMod) coreMod = await import("/studio/match-duels-core.js");
    if (!mapDataMod) mapDataMod = await import("/studio/map-data.js");
  }

  async function loadMapBundle(mapId) {
    if (!mapId) return null;
    if (mapCache.has(mapId)) return mapCache.get(mapId);
    await ensureModules();
    const fetchJson = async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`Failed to load ${url}`);
      return r.json();
    };
    const [mapData, mini] = await Promise.all([
      mapDataMod.loadMap(mapId, fetchJson),
      fetchJson(`/aim-maps/${mapId}.minimap.json`),
    ]);
    const img = await new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = mapData.image;
    });
    const bundle = { mapData, mini, img };
    mapCache.set(mapId, bundle);
    return bundle;
  }

  // ---------- DOM construction ----------
  const hud = document.createElement("div");
  hud.className = "md-hud";
  hud.innerHTML = `
    <span class="md-hud-tag" data-role="tag">DUEL</span>
    <span class="md-hud-info" data-role="info"></span>
    <button type="button" class="md-hud-btn" data-role="prev" title="Previous duel">◀ Prev</button>
    <button type="button" class="md-hud-btn is-accent" data-role="open" title="Open Match Duels Overlay (F8)">Match Duels (F8)</button>
    <button type="button" class="md-hud-btn" data-role="next" title="Next duel">Next ▶</button>
    <button type="button" class="md-hud-btn" data-role="dismiss" title="Hide duel bar">×</button>
  `;

  const backdrop = document.createElement("div");
  backdrop.className = "md-backdrop";
  backdrop.innerHTML = `
    <div class="md-modal" role="dialog" aria-label="Match Duels">
      <div class="md-header">
        <div class="md-brand"><span class="md-brand-dot"></span>Match Duels</div>
        <input class="md-input" data-role="match-input" type="text" placeholder="Paste Tracker.gg match URL or Match ID (e.g. https://tracker.gg/valorant/match/...)" />
        <select class="md-select" data-role="region" title="Match region (Auto probes automatically)">
          <option value="auto">Region: Auto</option>
          <option value="eu">EU</option>
          <option value="na">NA</option>
          <option value="ap">AP</option>
          <option value="kr">KR</option>
          <option value="br">BR</option>
          <option value="latam">LATAM</option>
        </select>
        <button type="button" class="md-btn is-primary" data-role="load-btn">Load Match</button>
        <button type="button" class="md-btn is-primary" data-role="vrf-btn" title="Load a local VALORANT .vrf replay (true 3D height, movement & abilities)">Load .vrf</button>
        <button type="button" class="md-btn" data-role="key-toggle">API Key</button>
        <button type="button" class="md-btn" data-role="import-btn" title="Import HenrikDev or Riot match JSON file">JSON</button>
        <button type="button" class="md-btn" data-role="sample-btn" title="Load a sample Ascent match">Sample</button>
        <button type="button" class="md-btn is-close" data-role="close-btn" title="Close (Esc)">×</button>
        <input type="file" accept=".json,application/json" data-role="file-input" style="display:none" />
      </div>
      <div class="md-keybar" data-role="keybar">
        <span>HenrikDev API key (free at <a href="https://docs.henrikdev.xyz/" target="_blank" rel="noreferrer">docs.henrikdev.xyz</a>):</span>
        <input class="md-input" data-role="key-input" type="password" placeholder="HDEV-..." style="max-width:300px;height:28px" />
        <button type="button" class="md-btn is-primary" data-role="key-save" style="height:28px">Save Key</button>
        <button type="button" class="md-btn" data-role="key-clear" style="height:28px">Clear</button>
        <span data-role="key-status"></span>
      </div>
      <div class="md-status" data-role="status-bar">
        <span data-role="status-text"></span>
        <span class="md-status-meta" data-role="match-meta"></span>
      </div>
      <div class="md-body">
        <div class="md-col">
          <div class="md-col-head"><span>1. Choose Player</span><span data-role="player-count"></span></div>
          <div class="md-list" data-role="players-list"></div>
        </div>
        <div class="md-col">
          <div class="md-col-head">
            <span>2. Choose Fight</span>
            <div class="md-filters" data-role="filters">
              <button type="button" class="md-chip is-active" data-filter="all">All</button>
              <button type="button" class="md-chip" data-filter="deaths">Deaths</button>
              <button type="button" class="md-chip" data-filter="kills">Kills</button>
            </div>
          </div>
          <div class="md-list" data-role="duels-list"></div>
        </div>
        <div class="md-col">
          <div class="md-col-head"><span>3. Duel Preview &amp; Play</span><span data-role="duel-callout"></span></div>
          <div class="md-preview">
            <div class="md-map-wrap">
              <canvas class="md-map-canvas" data-role="map-canvas" width="420" height="420"></canvas>
              <div class="md-map-legend">
                <span><i class="md-dot-lg" style="background:#3df0b5"></i>You</span>
                <span><i class="md-dot-lg" style="background:#ff4655"></i>Enemy</span>
                <span><i class="md-dot-lg" style="background:#4cc2ff"></i>Allies</span>
                <span><i class="md-dot-lg" style="background:#f5b841"></i>Nearby</span>
              </div>
            </div>
            <div data-role="ability-note" style="font-size:11px;color:#9aa5b6;line-height:1.35"></div>
            <div class="md-controls">
              <label class="md-field">Bot Behavior
                <select data-opt="move">
                  <option value="replay">Real Match Movement (VRF)</option>
                  <option value="strafe">A-D Strafe</option>
                  <option value="hold">Static Hold</option>
                  <option value="peek">Short Peek</option>
                  <option value="crouch">Crouch Hold</option>
                </select>
              </label>
              <label class="md-field">Bot Shoots
                <select data-opt="shoots">
                  <option value="off">Off (Aim Only)</option>
                  <option value="gold">Gold</option>
                  <option value="diamond">Diamond</option>
                  <option value="immortal">Immortal</option>
                  <option value="radiant">Radiant</option>
                </select>
              </label>
              <label class="md-field">Weapon
                <select data-opt="weapon">
                  <option value="match">Match Weapon</option>
                  <option value="vandal">Vandal</option>
                  <option value="phantom">Phantom</option>
                  <option value="sheriff">Sheriff</option>
                  <option value="ghost">Ghost</option>
                  <option value="operator">Operator</option>
                  <option value="guardian">Guardian</option>
                </select>
              </label>
              <label class="md-field">Perspective
                <select data-opt="perspective">
                  <option value="player">Play as Selected Player</option>
                  <option value="opponent">Play as Opponent</option>
                </select>
              </label>
              <label class="md-field">Start Timing (VRF)
                <select data-opt="startAt">
                  <option value="prefight">Rewind ~3s (Pre-Fight Swing)</option>
                  <option value="kill">Exact Duel Moment</option>
                </select>
              </label>
              <label class="md-field">Starting View
                <select data-opt="facing">
                  <option value="enemy">Face Enemy</option>
                  <option value="match">Exact Match View Angle</option>
                </select>
              </label>
              <label class="md-field">Enemy Flash
                <select data-opt="enemyFlash">
                  <option value="off">Off</option>
                  <option value="auto">Auto (Opponent's Flash)</option>
                  <option value="phoenix">Phoenix Flash</option>
                  <option value="kayo">KAY/O Flash</option>
                  <option value="reyna">Reyna Leer</option>
                  <option value="breach">Breach Flash</option>
                  <option value="skye">Skye Flash</option>
                  <option value="yoru">Yoru Flash</option>
                </select>
              </label>
              <label class="md-check">
                <input type="checkbox" data-opt-check="replayAbilities" />
                Replay real VRF smokes, walls &amp; flashes
              </label>
              <label class="md-check">
                <input type="checkbox" data-opt-check="realHp" />
                Match real enemy HP from replay
              </label>
              <label class="md-check">
                <input type="checkbox" data-opt-check="includeAllies" />
                Include alive allies in 3D (non-shooting agent models at exact match spots)
              </label>
              <label class="md-check">
                <input type="checkbox" data-opt-check="includeNearby" />
                Include nearby alive enemies (trade / 1vX practice)
              </label>
              <label class="md-check">
                <input type="checkbox" data-opt-check="addSmoke" />
                Place Omen smoke between you and enemy
              </label>
              <label class="md-check">
                <input type="checkbox" data-opt-check="countdown" />
                3-2-1 countdown before round starts
              </label>
            </div>
            <div class="md-actions">
              <button type="button" class="md-btn is-primary" data-role="play-btn" disabled>PLAY DUEL</button>
              <button type="button" class="md-btn" data-role="save-btn" disabled title="Save this duel permanently to Studio">Save to Studio</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const countdownEl = document.createElement("div");
  countdownEl.className = "md-countdown";
  countdownEl.innerHTML = `
    <div class="md-countdown-num" data-role="cd-num">3</div>
    <div class="md-countdown-sub" data-role="cd-sub"></div>
  `;

  let countdownTimers = [];
  let countdownArmPending = false;
  let audioCtx = null;

  function playBeep(freq, durSec = 0.09, gainVal = 0.08) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(gainVal, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + durSec);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + durSec);
    } catch {}
  }

  function clearCountdown() {
    for (const id of countdownTimers) clearTimeout(id);
    countdownTimers = [];
    countdownEl.classList.remove("is-active");
  }

  function startCountdown() {
    if (!state.activeSession || state.options.countdown === false) return;
    const duel = currentDuel();
    if (!duel) return;
    clearCountdown();
    attachDom();
    const numEl = countdownEl.querySelector('[data-role="cd-num"]');
    const subEl = countdownEl.querySelector('[data-role="cd-sub"]');
    subEl.textContent = `R${duel.round} · vs ${duel.opponentAgent} (${duel.weaponName}, ${duel.distanceMeters}m)`;
    countdownEl.classList.add("is-active");

    const showStep = (text, isGo, freq) => {
      numEl.textContent = text;
      numEl.classList.toggle("is-go", isGo);
      // Restart pop animation
      numEl.style.animation = "none";
      void numEl.offsetWidth;
      numEl.style.animation = "";
      playBeep(freq, isGo ? 0.14 : 0.08, isGo ? 0.11 : 0.07);
    };

    showStep("3", false, 520);
    countdownTimers.push(setTimeout(() => showStep("2", false, 520), 1000));
    countdownTimers.push(setTimeout(() => showStep("1", false, 520), 2000));
    countdownTimers.push(setTimeout(() => showStep("FIGHT!", true, 880), 3000));
    countdownTimers.push(setTimeout(() => clearCountdown(), 3650));
  }

  function attachDom() {
    if (!document.body) return;
    if (!hud.isConnected) document.body.appendChild(hud);
    if (!countdownEl.isConnected) document.body.appendChild(countdownEl);
    if (!backdrop.isConnected) document.body.appendChild(backdrop);
  }
  if (document.body) attachDom();
  else addEventListener("DOMContentLoaded", attachDom, { once: true });

  const q = (sel) => backdrop.querySelector(sel);
  const qHud = (sel) => hud.querySelector(sel);

  async function refreshApiKeyState() {
    if (!window.__aimDesktop?.matchDuels?.getApiKey) return;
    try {
      const info = await window.__aimDesktop.matchDuels.getApiKey();
      state.hasApiKey = !!info?.hasKey;
      state.apiKeyMasked = info?.masked || "";
      q('[data-role="key-status"]').textContent = state.hasApiKey
        ? `Saved (${state.apiKeyMasked}${info.fromEnv ? " · env" : ""})`
        : "No key saved";
      q('[data-role="key-toggle"]').textContent = state.hasApiKey ? "API Key ✓" : "API Key";
    } catch {}
  }

  function currentDuel() {
    return state.duels.find((d) => d.id === state.duelId) || state.duels[0] || null;
  }

  async function rebuildDuels() {
    if (!state.match) {
      state.duels = [];
      return;
    }
    await ensureModules();
    let callouts = [];
    if (state.match.mapId) {
      const bundle = await loadMapBundle(state.match.mapId).catch(() => null);
      callouts = bundle?.mini?.callouts || [];
    }
    if (!state.playerPuuid || !state.match.players.some((p) => p.puuid === state.playerPuuid)) {
      state.playerPuuid = state.match.players[0]?.puuid || "";
    }
    state.duels = coreMod.getPlayerDuels(state.match, state.playerPuuid, state.filter, callouts);
    if (!state.duels.some((d) => d.id === state.duelId)) {
      state.duelId = state.duels[0]?.id || "";
    }
  }

  async function drawMinimap() {
    const canvas = q('[data-role="map-canvas"]');
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#0a0c11";
    ctx.fillRect(0, 0, W, H);

    if (!state.match?.mapId) {
      ctx.fillStyle = "#6e788a";
      ctx.font = "13px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(state.match ? `Map "${state.match.mapName}" not in openVaim` : "Load a match to preview duels", W / 2, H / 2);
      return;
    }

    const bundle = await loadMapBundle(state.match.mapId).catch(() => null);
    if (!bundle) return;
    if (bundle.img) ctx.drawImage(bundle.img, 0, 0, W, H);

    const toPx = (pos) => {
      const uv = bundle.mapData.toUV(pos.x, pos.z);
      return { x: uv.u * W, y: uv.v * H };
    };

    // Plot all duels for this player as clickable dots
    for (const d of state.duels) {
      const p = toPx(d.playerPos);
      const selected = d.id === state.duelId;
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? 7 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = d.outcome === "kill" ? "rgba(61, 240, 181, 0.75)" : "rgba(255, 70, 85, 0.75)";
      ctx.fill();
      if (selected) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
      }
    }

    const duel = currentDuel();
    if (!duel) return;
    const swap = state.options.perspective === "opponent";
    const you = toPx(swap ? duel.enemyPos : duel.playerPos);
    const enemy = toPx(swap ? duel.playerPos : duel.enemyPos);

    // Sightline
    ctx.beginPath();
    ctx.moveTo(you.x, you.y);
    ctx.lineTo(enemy.x, enemy.y);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Alive allies
    if (!swap && Array.isArray(duel.aliveAllies)) {
      for (const ally of duel.aliveAllies) {
        const a = toPx(ally.pos);
        ctx.beginPath();
        ctx.arc(a.x, a.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = state.options.includeAllies ? "#4cc2ff" : "rgba(76, 194, 255, 0.35)";
        ctx.fill();
        ctx.strokeStyle = "#10131a";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Optional Omen smoke preview
    if (state.options.addSmoke) {
      const mx = (you.x + enemy.x) / 2;
      const my = (you.y + enemy.y) / 2;
      ctx.beginPath();
      ctx.arc(mx, my, 12, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(148, 122, 255, 0.35)";
      ctx.fill();
      ctx.strokeStyle = "rgba(180, 160, 255, 0.85)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Real VRF active smokes
    if (state.options.replayAbilities !== false && Array.isArray(duel.smokes)) {
      for (const sm of duel.smokes.slice(0, 4)) {
        const sp = toPx(sm.pos);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 13, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(168, 130, 255, 0.38)";
        ctx.fill();
        ctx.strokeStyle = "rgba(205, 180, 255, 0.9)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Real VRF recent flashes
    if (state.options.replayAbilities !== false && Array.isArray(duel.flashes)) {
      for (const fl of duel.flashes.slice(0, 3)) {
        const fp = toPx(fl.pos);
        ctx.beginPath();
        ctx.arc(fp.x, fp.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = "#ffe066";
        ctx.fill();
        ctx.strokeStyle = "#ff8c00";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Real VRF active walls (Sage / Viper / Harbor / Phoenix)
    if (state.options.replayAbilities !== false && Array.isArray(duel.walls)) {
      for (const w of duel.walls.slice(0, 8)) {
        const wp = toPx(w.pos);
        const rad = ((w.turnDeg || 0) * Math.PI) / 180;
        const halfLenPx = Math.max(4, (w.width || 2.6) * 0.5 * bundle.mini.transform.scaleU * W);
        const dx = Math.cos(rad) * halfLenPx;
        const dy = -Math.sin(rad) * halfLenPx;
        ctx.beginPath();
        ctx.moveTo(wp.x - dx, wp.y - dy);
        ctx.lineTo(wp.x + dx, wp.y + dy);
        ctx.strokeStyle = "#57d9d2";
        ctx.lineWidth = 4;
        ctx.lineCap = "round";
        ctx.stroke();
      }
    }

    // Real VRF planted Spike marker
    if (duel.spikePlanted && duel.spikePos) {
      const sk = toPx(duel.spikePos);
      ctx.save();
      ctx.translate(sk.x, sk.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = "#ff9f1c";
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.fillRect(-4.5, -4.5, 9, 9);
      ctx.strokeRect(-4.5, -4.5, 9, 9);
      ctx.restore();
    }

    // Real VRF player pre-fight movement trail
    const playerTrack = swap ? duel.enemyTrack : duel.playerTrack;
    if (Array.isArray(playerTrack) && playerTrack.length >= 2) {
      ctx.beginPath();
      playerTrack.forEach((pt, i) => {
        const p = toPx({ x: pt[1], z: pt[3] });
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = state.options.startAt === "prefight" ? "rgba(61, 240, 181, 0.9)" : "rgba(61, 240, 181, 0.35)";
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    // Real VRF enemy pre-fight movement trail
    const enemyTrack = swap ? duel.playerTrack : duel.enemyTrack;
    if (Array.isArray(enemyTrack) && enemyTrack.length >= 2) {
      ctx.beginPath();
      enemyTrack.forEach((pt, i) => {
        const p = toPx({ x: pt[1], z: pt[3] });
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = state.options.move === "replay" ? "rgba(255, 115, 92, 0.95)" : "rgba(255, 115, 92, 0.4)";
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Nearby enemies
    if (state.options.includeNearby && !swap) {
      for (const other of (duel.nearbyEnemies || []).slice(0, 2)) {
        const o = toPx(other.pos);
        ctx.beginPath();
        ctx.arc(o.x, o.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = "#f5b841";
        ctx.fill();
        ctx.strokeStyle = "#10131a";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Enemy marker
    ctx.beginPath();
    ctx.arc(enemy.x, enemy.y, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = "#ff4655";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fff";
    ctx.stroke();

    // Player marker
    ctx.beginPath();
    ctx.arc(you.x, you.y, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = "#3df0b5";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
  }

  function renderHud() {
    const inSession = !!document.querySelector(".al-aimlab-root");
    const duel = currentDuel();
    const show = state.activeSession && !!state.match && !!duel && !state.open && !document.pointerLockElement;
    hud.classList.toggle("is-visible", show);
    if (!show) return;
    const idx = state.duels.findIndex((d) => d.id === duel.id);
    const player = state.match.players.find((p) => p.puuid === state.playerPuuid);
    const tagEl = qHud('[data-role="tag"]');
    tagEl.textContent = duel.outcome === "kill" ? "KILL" : "DEATH";
    tagEl.classList.toggle("is-kill", duel.outcome === "kill");
    qHud('[data-role="info"]').textContent = `${player?.name || "Player"} · R${duel.round} vs ${duel.opponentAgent} (${duel.weaponName}, ${duel.distanceMeters}m) [${idx + 1}/${state.duels.length}]${inSession ? "" : " · Lobby"}`;
    qHud('[data-role="prev"]').disabled = idx <= 0;
    qHud('[data-role="next"]').disabled = idx < 0 || idx >= state.duels.length - 1;
  }

  async function render() {
    attachDom();
    backdrop.classList.toggle("is-open", state.open);

    const statusBar = q('[data-role="status-bar"]');
    statusBar.classList.toggle("is-error", !!state.error);
    q('[data-role="status-text"]').textContent = state.error || state.status;
    q('[data-role="match-meta"]').textContent = state.match
      ? `${state.match.mapName} · ${state.match.mode} · ${state.match.score?.Red ?? 0}–${state.match.score?.Blue ?? 0} · ${state.match.duels.length} duels`
      : "";

    // Sync controls
    for (const sel of backdrop.querySelectorAll("[data-opt]")) {
      const k = sel.getAttribute("data-opt");
      if (state.options[k] !== undefined) sel.value = state.options[k];
    }
    for (const chk of backdrop.querySelectorAll("[data-opt-check]")) {
      const k = chk.getAttribute("data-opt-check");
      chk.checked = !!state.options[k];
    }

    for (const chip of backdrop.querySelectorAll(".md-chip")) {
      chip.classList.toggle("is-active", chip.getAttribute("data-filter") === state.filter);
    }

    // Players list
    const playersEl = q('[data-role="players-list"]');
    playersEl.innerHTML = "";
    if (!state.match) {
      q('[data-role="player-count"]').textContent = "";
      playersEl.innerHTML = '<div class="md-empty">No match loaded yet.<br/>Paste a Tracker.gg link above or click <b>Sample</b>.</div>';
    } else {
      q('[data-role="player-count"]').textContent = `${state.match.players.length}`;
      const teams = [
        { key: "Red", label: `Red Team (${state.match.score?.Red ?? 0})`, blue: false },
        { key: "Blue", label: `Blue Team (${state.match.score?.Blue ?? 0})`, blue: true },
      ];
      for (const team of teams) {
        const list = state.match.players.filter((p) => p.team === team.key);
        if (!list.length) continue;
        const lbl = document.createElement("div");
        lbl.className = "md-team-label" + (team.blue ? " is-blue" : "");
        lbl.textContent = team.label;
        playersEl.appendChild(lbl);
        for (const p of list) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "md-player" + (p.puuid === state.playerPuuid ? " is-active" : "");
          btn.innerHTML = `
            <div style="min-width:0">
              <div class="md-player-name"></div>
              <div class="md-player-sub"></div>
            </div>
            <div class="md-player-kda"></div>
          `;
          btn.querySelector(".md-player-name").textContent = p.tag ? `${p.name}#${p.tag}` : p.name;
          btn.querySelector(".md-player-sub").textContent = `${p.agent} · ${p.duelCount || 0} fights`;
          btn.querySelector(".md-player-kda").textContent = `${p.kills}/${p.deaths}/${p.assists}`;
          btn.addEventListener("click", async () => {
            state.playerPuuid = p.puuid;
            state.duelId = "";
            await rebuildDuels();
            savePersisted();
            render();
          });
          playersEl.appendChild(btn);
        }
      }
    }

    // Duels list
    const duelsEl = q('[data-role="duels-list"]');
    duelsEl.innerHTML = "";
    if (!state.match) {
      duelsEl.innerHTML = '<div class="md-empty">Select a player to see all their duels.</div>';
    } else if (!state.duels.length) {
      duelsEl.innerHTML = '<div class="md-empty">No fights match this filter.</div>';
    } else {
      for (const d of state.duels) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "md-duel" + (d.id === state.duelId ? " is-active" : "");
        const timeStr = coreMod ? coreMod.formatRoundTime(d.timeMs) : "";
        btn.innerHTML = `
          <div class="md-duel-top">
            <span class="md-duel-title"></span>
            <span class="md-badge ${d.outcome === "kill" ? "is-kill" : "is-death"}">${d.outcome === "kill" ? "Kill" : "Death"}</span>
          </div>
          <div class="md-duel-sub">
            <span class="md-duel-left"></span>
            <span class="md-duel-right"></span>
          </div>
        `;
        const tags = [];
        if (d.multikill > 1 && d.outcome === "kill") tags.push(`${d.multikill}K`);
        if (d.spikePlanted) tags.push("Post-Plant");
        if (d.playerBlindedSec || d.enemyBlindedSec) tags.push("Blinded");
        if (d.walls?.length) tags.push("Wall");
        if (d.smokes?.length) tags.push("Smoke");
        if (d.flashes?.length) tags.push("Flash");
        if (Number.isFinite(d.heightDelta) && Math.abs(d.heightDelta) >= 0.6) {
          tags.push(`${d.heightDelta > 0 ? "▲+" : "▼"}${d.heightDelta}m`);
        }
        const weapLabel = (d.playerWeapon && d.enemyWeapon && d.playerWeapon !== d.enemyWeapon)
          ? `${d.playerWeapon} vs ${d.enemyWeapon}`
          : d.weaponName;
        btn.querySelector(".md-duel-title").textContent = `R${d.round} · vs ${d.opponentAgent} (${d.opponentName})`;
        btn.querySelector(".md-duel-left").textContent = `${weapLabel} · ${d.distanceMeters}m${d.callout ? ` · ${d.callout}` : ""}${tags.length ? ` · ${tags.join(" · ")}` : ""}`;
        btn.querySelector(".md-duel-right").textContent = timeStr;
        btn.addEventListener("click", () => {
          state.duelId = d.id;
          savePersisted();
          render();
        });
        duelsEl.appendChild(btn);
      }
    }

    const duel = currentDuel();
    q('[data-role="duel-callout"]').textContent = duel
      ? `R${duel.round} · ${duel.callout || state.match.mapName} · ${duel.distanceMeters}m`
      : "";
    const abilityEl = q('[data-role="ability-note"]');
    if (abilityEl) {
      if (!duel) {
        abilityEl.textContent = "";
      } else {
        const allyCount = (duel.aliveAllies || []).length;
        const enemyCount = (duel.nearbyEnemies || []).length;
        if (state.match?.source === "vrf") {
          const smCount = (duel.smokes || []).length;
          const flCount = (duel.flashes || []).length;
          const wallCount = (duel.walls || []).length;
          const hasTrack = Array.isArray(duel.enemyTrack) && duel.enemyTrack.length >= 4;
          const trackSecs = hasTrack ? duel.enemyTrack[duel.enemyTrack.length - 1][0] : 0;
          const parts = [
            `VRF 3D`,
            `${duel.playerWeapon || duel.weaponName}${duel.playerHp ? ` (${duel.playerHp} HP)` : ""} vs ${duel.enemyWeapon || duel.weaponName}${duel.enemyHp ? ` (${duel.enemyHp} HP)` : ""}`,
          ];
          if (Number.isFinite(duel.heightDelta) && Math.abs(duel.heightDelta) >= 0.4) {
            parts.push(`ΔY ${duel.heightDelta > 0 ? "+" : ""}${duel.heightDelta}m`);
          }
          if (hasTrack) parts.push(`${trackSecs.toFixed(1)}s tracks`);
          if (smCount) parts.push(`${smCount} smoke${smCount > 1 ? "s" : ""}`);
          if (wallCount) parts.push(`${wallCount} wall seg${wallCount > 1 ? "s" : ""}`);
          if (flCount) parts.push(`${flCount} flash${flCount > 1 ? "es" : ""}`);
          if (duel.playerBlindedSec) parts.push(`You blinded ${duel.playerBlindedSec}s`);
          if (duel.enemyBlindedSec) parts.push(`Enemy blinded ${duel.enemyBlindedSec}s`);
          if (duel.spikePlanted) parts.push("Spike planted");
          parts.push(`${allyCount} allies · ${enemyCount} nearby`);
          abilityEl.textContent = parts.join(" · ");
        } else {
          const oc = duel.opponentCasts;
          const castsText = oc
            ? `Opponent R${duel.round} casts: C:${oc.c} Q:${oc.q} E:${oc.e} X:${oc.x}`
            : "Riot API does not record ability positions (load a .vrf replay for real 3D height, movement & abilities)";
          abilityEl.textContent = `Alive snapshot: ${allyCount} allies, ${enemyCount} nearby enemies · ${castsText}`;
        }
      }
    }
    const canPlay = !!(state.match?.mapId && duel && !state.loading);
    q('[data-role="play-btn"]').disabled = !canPlay;
    q('[data-role="save-btn"]').disabled = !canPlay;

    await drawMinimap();
    renderHud();
  }

  async function launchDuel(duel, { savePermanent = false } = {}) {
    if (!state.match || !duel) return;
    try {
      state.loading = true;
      state.error = "";
      state.status = `Preparing R${duel.round} vs ${duel.opponentAgent} on ${state.match.mapName}…`;
      render();

      await ensureModules();
      const bundle = await loadMapBundle(state.match.mapId);
      const { drill, doc } = coreMod.buildDuelDrill(state.match, duel, bundle?.mapData, state.options);

      if (savePermanent) {
        if (!window.__aimDesktop?.matchDuels?.saveToStudio) {
          throw new Error("Saving to Studio requires the openVaim desktop app.");
        }
        const res = await window.__aimDesktop.matchDuels.saveToStudio({ drill, doc });
        state.loading = false;
        state.status = `Saved "${drill.name}" to Studio (code ${res.code}).`;
        render();
        return;
      }

      let code = null;
      if (window.__aimDesktop?.matchDuels?.stageDuel) {
        const res = await window.__aimDesktop.matchDuels.stageDuel({ doc, name: drill.name, description: drill.note });
        code = res?.code;
      } else {
        const r = await fetch("/api/local/match-duels/stage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ doc, name: drill.name, description: drill.note }),
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Could not stage duel.");
        code = j.code;
      }
      if (!code) throw new Error("Failed to stage duel scene.");

      state.duelId = duel.id;
      state.activeSession = true;
      state.open = false;
      state.loading = false;
      try { document.activeElement?.blur?.(); } catch {}
      try { sessionStorage.setItem("md_arm_countdown", "1"); } catch {}
      savePersisted();
      // Reload /aim with #match-duel=<code> so the workshop list picks up the fresh staged scene immediately.
      location.assign(`/aim#match-duel=${code}`);
      if (location.pathname === "/aim") location.reload();
    } catch (err) {
      state.loading = false;
      state.error = err?.message || String(err);
      render();
    }
  }

  async function loadMatchFromInput() {
    await ensureModules();
    const rawInput = q('[data-role="match-input"]').value.trim();
    const matchId = coreMod.extractMatchId(rawInput);
    if (!matchId) {
      state.error = "Please paste a valid Tracker.gg match URL or VALORANT Match ID (UUID).";
      render();
      return;
    }
    const region = q('[data-role="region"]').value || "auto";
    state.loading = true;
    state.error = "";
    state.status = `Fetching match ${matchId}…`;
    render();

    try {
      let res;
      if (window.__aimDesktop?.matchDuels?.fetchMatch) {
        res = await window.__aimDesktop.matchDuels.fetchMatch({ matchId, region });
      } else {
        const r = await fetch("/api/local/match-duels/fetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ matchId, region }),
        });
        res = await r.json();
      }
      if (!res?.ok) {
        if (res?.needsKey) q('[data-role="keybar"]').classList.add("is-open");
        throw new Error(res?.error || "Could not fetch match.");
      }
      const parsed = coreMod.parseMatchData(res.data);
      state.match = parsed;
      state.playerPuuid = parsed.players[0]?.puuid || "";
      state.duelId = "";
      state.status = `Loaded ${parsed.mapName} (${parsed.duels.length} duels). Pick a player and fight.`;
      state.error = parsed.mapId ? "" : `Map "${parsed.mapName}" is not in openVaim's 3D map library yet.`;
      await rebuildDuels();
      savePersisted();
    } catch (err) {
      state.error = err?.message || String(err);
    } finally {
      state.loading = false;
      render();
    }
  }

  // ---------- Event wiring ----------
  q('[data-role="close-btn"]').addEventListener("click", () => {
    state.open = false;
    render();
  });
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) {
      state.open = false;
      render();
    }
  });
  q('[data-role="load-btn"]').addEventListener("click", loadMatchFromInput);
  q('[data-role="vrf-btn"]').addEventListener("click", async () => {
    if (!window.__aimDesktop?.matchDuels?.pickVrf) {
      state.error = "Loading .vrf replays requires the openVaim desktop app.";
      render();
      return;
    }
    try {
      await ensureModules();
      state.loading = true;
      state.error = "";
      state.status = "Select a VALORANT .vrf replay… (parsing takes ~5–8s on first load, then instant from cache)";
      render();
      const res = await window.__aimDesktop.matchDuels.pickVrf();
      if (res?.canceled) {
        state.loading = false;
        state.status = state.match ? `Loaded ${state.match.mapName}.` : "Cancelled .vrf selection.";
        render();
        return;
      }
      if (!res?.ok || !res.data) {
        throw new Error(res?.error || "Could not parse .vrf replay.");
      }
      const parsed = coreMod.parseMatchData(res.data);
      state.match = parsed;
      state.playerPuuid = parsed.players[0]?.puuid || "";
      state.duelId = "";
      state.options.move = "replay";
      state.options.replayAbilities = true;
      state.error = parsed.mapId ? "" : `Map "${parsed.mapName}" is not in openVaim's 3D map library yet.`;
      state.status = `Loaded VRF 3D replay ${parsed.mapName} (${parsed.duels.length} duels${res.cached ? ", cached" : `, parsed in ${((parsed.parseMs || 0) / 1000).toFixed(1)}s`}) from ${res.fileName || "replay.vrf"}.`;
      await rebuildDuels();
      savePersisted();
    } catch (err) {
      state.error = err?.message || String(err);
    } finally {
      state.loading = false;
      render();
    }
  });
  q('[data-role="match-input"]').addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadMatchFromInput();
  });

  q('[data-role="key-toggle"]').addEventListener("click", () => {
    q('[data-role="keybar"]').classList.toggle("is-open");
  });
  q('[data-role="key-save"]').addEventListener("click", async () => {
    const val = q('[data-role="key-input"]').value.trim();
    if (!val || !window.__aimDesktop?.matchDuels?.setApiKey) return;
    await window.__aimDesktop.matchDuels.setApiKey(val);
    q('[data-role="key-input"]').value = "";
    await refreshApiKeyState();
    state.error = "";
    state.status = "HenrikDev API key saved locally.";
    render();
  });
  q('[data-role="key-clear"]').addEventListener("click", async () => {
    if (!window.__aimDesktop?.matchDuels?.setApiKey) return;
    await window.__aimDesktop.matchDuels.setApiKey("");
    await refreshApiKeyState();
    state.status = "HenrikDev API key cleared.";
    render();
  });

  q('[data-role="import-btn"]').addEventListener("click", () => q('[data-role="file-input"]').click());
  q('[data-role="file-input"]').addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      await ensureModules();
      const raw = JSON.parse(await file.text());
      const parsed = coreMod.parseMatchData(raw);
      state.match = parsed;
      state.playerPuuid = parsed.players[0]?.puuid || "";
      state.duelId = "";
      state.error = parsed.mapId ? "" : `Map "${parsed.mapName}" is not in openVaim yet.`;
      state.status = `Imported ${parsed.mapName} (${parsed.duels.length} duels) from ${file.name}.`;
      await rebuildDuels();
      savePersisted();
      render();
    } catch (err) {
      state.error = err?.message || "Invalid match JSON file.";
      render();
    }
  });

  q('[data-role="sample-btn"]').addEventListener("click", async () => {
    await ensureModules();
    state.match = coreMod.createSampleMatch();
    state.playerPuuid = state.match.players[0]?.puuid || "";
    state.duelId = "";
    state.error = "";
    state.status = "Loaded sample Ascent match. Pick any player & fight, then click PLAY DUEL.";
    await rebuildDuels();
    savePersisted();
    render();
  });

  q('[data-role="filters"]').addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    state.filter = btn.getAttribute("data-filter");
    state.duelId = "";
    await rebuildDuels();
    savePersisted();
    render();
  });

  for (const sel of backdrop.querySelectorAll("[data-opt]")) {
    sel.addEventListener("change", () => {
      state.options[sel.getAttribute("data-opt")] = sel.value;
      savePersisted();
      render();
    });
  }
  for (const chk of backdrop.querySelectorAll("[data-opt-check]")) {
    chk.addEventListener("change", (e) => {
      state.options[chk.getAttribute("data-opt-check")] = !!e.target.checked;
      savePersisted();
      render();
    });
  }

  // Click on minimap dots to select a fight
  q('[data-role="map-canvas"]').addEventListener("click", async (e) => {
    if (!state.match?.mapId || !state.duels.length) return;
    const bundle = await loadMapBundle(state.match.mapId).catch(() => null);
    if (!bundle) return;
    const rect = e.target.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    let best = null;
    let bestD = 0.045;
    for (const d of state.duels) {
      const uv = bundle.mapData.toUV(d.playerPos.x, d.playerPos.z);
      const dist = Math.hypot(uv.u - u, uv.v - v);
      if (dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    if (best) {
      state.duelId = best.id;
      savePersisted();
      render();
    }
  });

  q('[data-role="play-btn"]').addEventListener("click", () => launchDuel(currentDuel()));
  q('[data-role="save-btn"]').addEventListener("click", () => launchDuel(currentDuel(), { savePermanent: true }));

  // Floating HUD controls
  qHud('[data-role="open"]').addEventListener("click", () => openOverlay());
  qHud('[data-role="prev"]').addEventListener("click", () => {
    const idx = state.duels.findIndex((d) => d.id === state.duelId);
    if (idx > 0) launchDuel(state.duels[idx - 1]);
  });
  qHud('[data-role="next"]').addEventListener("click", () => {
    const idx = state.duels.findIndex((d) => d.id === state.duelId);
    if (idx >= 0 && idx < state.duels.length - 1) launchDuel(state.duels[idx + 1]);
  });
  qHud('[data-role="dismiss"]').addEventListener("click", () => {
    state.activeSession = false;
    savePersisted();
    renderHud();
  });

  async function openOverlay() {
    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch {}
    }
    state.open = true;
    await refreshApiKeyState();
    if (state.match && !state.duels.length) await rebuildDuels();
    render();
  }
  window.__aimOpenMatchDuels = openOverlay;

  // F8 toggles the Match Duels overlay anytime; Esc closes it.
  addEventListener("keydown", (e) => {
    if (e.key === "F8") {
      e.preventDefault();
      if (state.open) {
        state.open = false;
        render();
      } else {
        openOverlay();
      }
    } else if (e.key === "Escape" && state.open) {
      e.preventDefault();
      state.open = false;
      render();
    }
  });

  // Keep HUD synced with pointer lock state & trigger 3-2-1 when entering a Match Duel
  let wasInSession = false;
  document.addEventListener("pointerlockchange", () => {
    renderHud();
    if (document.pointerLockElement && countdownArmPending && state.activeSession) {
      countdownArmPending = false;
      startCountdown();
    } else if (!document.pointerLockElement) {
      clearCountdown();
    }
  });
  setInterval(() => {
    const inSession = !!document.querySelector(".al-aimlab-root");
    if (inSession && !wasInSession && state.activeSession) {
      countdownArmPending = true;
      if (document.pointerLockElement) {
        countdownArmPending = false;
        startCountdown();
      }
    } else if (!inSession && wasInSession) {
      clearCountdown();
    }
    wasInSession = inSession;
    renderHud();
  }, 250);

  // Restore last match on startup
  loadPersisted();
  try {
    if (sessionStorage.getItem("md_arm_countdown") === "1") {
      sessionStorage.removeItem("md_arm_countdown");
      countdownArmPending = true;
    }
  } catch {}
  if (state.match) {
    rebuildDuels().then(renderHud).catch(() => {});
  }
})();
