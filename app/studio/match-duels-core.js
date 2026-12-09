// Match Duels core: parses VALORANT match data (Tracker.gg Match ID via HenrikDev v2/v4 or
// Riot Match-v1 JSON), maps Riot world coordinates onto open-aim's 3D maps, and compiles any
// selected player's duel into a playable schemaVersion 2 drill.

import { MAPS, WEAPONS, LOOKS, FLASH_AGENTS, newDrill, newBot, newSmoke, newBlock, compile } from "./drill.js";

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// Maps VALORANT display names and internal map codenames to open-aim map IDs.
const MAP_ALIASES = {
  ascent: "ascent",
  split: "bonsai",
  bonsai: "bonsai",
  haven: "triad",
  triad: "triad",
  bind: "duality",
  duality: "duality",
  icebox: "port",
  port: "port",
  fracture: "canyon",
  canyon: "canyon",
  pearl: "pitt",
  pitt: "pitt",
  lotus: "jam",
  jam: "jam",
  sunset: "juliett",
  juliett: "juliett",
  abyss: "infinity",
  infinity: "infinity",
  corrode: "rook",
  rook: "rook",
  summit: "plummet",
  plummet: "plummet",
};

const AVAILABLE_MAPS = new Set(MAPS.map(([id]) => id));
const AVAILABLE_WEAPONS = new Set(WEAPONS.map(([id]) => id));
const AVAILABLE_LOOKS = new Set(LOOKS.map(([id]) => id));
const AVAILABLE_FLASH_AGENTS = new Set(FLASH_AGENTS.map(([id]) => id));

const WEAPON_UUID_MAP = {
  "9c82e19d-4575-0200-1a81-3eacf00cf872": "vandal",
  "ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a": "phantom",
  "e336c6b8-418d-9340-d77f-7a9e4cfe0702": "sheriff",
  "1baa85b4-4c70-1284-64bb-6481dfc3bb4e": "ghost",
  "29a0cfab-485b-f5d5-779a-b59f85e204a8": "classic",
  "42da8ccc-40d5-affc-beec-15aa47b42eda": "shorty",
  "44d4e95c-4157-0037-81b2-17841bf2e8e3": "frenzy",
  "f7e1b454-4ad4-1063-ec0a-159e56b58941": "stinger",
  "462080d1-4035-2937-7c09-27aa2a5c27a7": "spectre",
  "910be174-449b-c412-ab22-d0873436b21b": "bucky",
  "ec845bf4-4f79-ddda-a3da-0db3774b2794": "judge",
  "ae3de142-4d85-2547-dd26-4e90bed35cf7": "bulldog",
  "4ade7faa-4cf1-8376-95ef-39884480959b": "guardian",
  "c4883e50-4494-202c-3ec3-6b8a9284f00b": "marshal",
  "5f0aaf7a-4289-3998-d5ff-eb9a5cf7ef5c": "outlaw",
  "a03b24d3-4319-996d-0f8c-94bbfba1dfc7": "operator",
  "55d8a0f4-4274-ca67-fe2c-06ab45efdf58": "ares",
  "63e6c2b6-4a8e-869c-3d4c-e38355226584": "odin",
};

export function extractMatchId(input) {
  const s = String(input || "").trim();
  const m = UUID_RE.exec(s);
  return m ? m[0].toLowerCase() : "";
}

export function resolveOpenAimMapId(rawMap) {
  if (!rawMap) return null;
  const raw = String(rawMap).trim();
  const tail = raw.includes("/") ? raw.split("/").filter(Boolean).pop() : raw;
  const key = String(tail || raw).toLowerCase().replace(/[^a-z0-9]/g, "");
  const mapped = MAP_ALIASES[key] || key;
  return AVAILABLE_MAPS.has(mapped) ? mapped : null;
}

// Verified against valorant-api.com/v1/maps and app/site/aim-maps/*.minimap.json:
// u = riotY * (scaleU / 100) + offsetU  =>  openAimX = riotY / 100
// v = riotX * (-scaleV / 100) + offsetV =>  openAimZ = -riotX / 100
export function riotToOpenAim(riotX, riotY) {
  const rx = Number(riotX);
  const ry = Number(riotY);
  if (!Number.isFinite(rx) || !Number.isFinite(ry)) return null;
  return { x: Math.round((ry / 100) * 100) / 100, z: Math.round((-rx / 100) * 100) / 100 };
}

// In Riot's XY plane, view_radians=0 points along +riotX (which is -openAimZ, i.e., open-aim yaw 0).
// Positive view_radians rotates toward +riotY (+openAimX), which is clockwise in open-aim (negative yaw).
export function riotYawToOpenAimDeg(viewRadians) {
  const r = Number(viewRadians);
  if (!Number.isFinite(r)) return null;
  let deg = (-r * 180) / Math.PI;
  while (deg > 180) deg -= 360;
  while (deg < -180) deg += 360;
  const rounded = Math.round(deg * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

export function yawDegBetween(a, b) {
  if (!a || !b) return 0;
  const rad = Math.atan2(-(b.x - a.x), -(b.z - a.z));
  return Math.round(((rad * 180) / Math.PI) * 10) / 10;
}

export function mapAgentToLook(agentName) {
  if (!agentName) return "phoenix";
  const key = String(agentName).toLowerCase().replace(/[^a-z]/g, "");
  if (key === "kayo") return "kayo";
  if (AVAILABLE_LOOKS.has(key)) return key;
  return "phoenix";
}

export function mapWeaponToId(weaponNameOrUuid) {
  if (!weaponNameOrUuid) return "vandal";
  const raw = String(weaponNameOrUuid).trim().toLowerCase();
  if (WEAPON_UUID_MAP[raw]) return WEAPON_UUID_MAP[raw];
  const key = raw.replace(/[^a-z]/g, "");
  if (AVAILABLE_WEAPONS.has(key)) return key;
  if (key.includes("headhunter")) return "headhunter";
  if (key.includes("tourdeforce")) return "tourdeforce";
  return "vandal";
}

export function formatRoundTime(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms || 0) / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function nearestCallout(callouts, x, z) {
  if (!Array.isArray(callouts) || !callouts.length) return "";
  let best = null;
  let bestD = Infinity;
  for (const c of callouts) {
    const d = Math.hypot(c.x - x, c.z - z);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best ? best.name : "";
}

function normTeam(t) {
  const s = String(t || "").toLowerCase();
  if (s === "red" || s === "attackers" || s === "attack") return "Red";
  if (s === "blue" || s === "defenders" || s === "defense") return "Blue";
  return t || "Unknown";
}

// Normalizes open-aim VRF JSON, HenrikDev v4, HenrikDev v2, or official Riot Match-v1 JSON.
export function parseMatchData(raw) {
  const root = raw && raw.data && !raw.matchInfo && raw.format !== "openaim-vrf-v1" ? raw.data : raw;
  if (!root || typeof root !== "object") throw new Error("Empty or invalid match JSON.");

  if (root.format === "openaim-vrf-v1" && Array.isArray(root.players)) {
    return parseVrfMatch(root);
  }
  if (root.matchInfo && Array.isArray(root.players)) {
    return parseRiotV1(root);
  }
  if (root.metadata && Array.isArray(root.players)) {
    return parseHenrikV4(root);
  }
  if (root.metadata && root.players && Array.isArray(root.players.all_players)) {
    return parseHenrikV2(root);
  }
  throw new Error("Unrecognized VALORANT match format. Expected .vrf replay, HenrikDev v2/v4, or Riot Match-v1 JSON.");
}

function parseVrfMatch(data) {
  const mapId = resolveOpenAimMapId(data.mapName || data.mapRaw);
  const mapName = (MAPS.find(([id]) => id === mapId) || [null, data.mapName || "Unknown"])[1];
  const players = (data.players || []).map((p) => ({
    puuid: p.puuid,
    name: p.name || p.agent || "Player",
    tag: p.tag || "",
    team: normTeam(p.team),
    agent: p.agent || "Phoenix",
    lookId: mapAgentToLook(p.agent),
    kills: p.kills ?? 0,
    deaths: p.deaths ?? 0,
    assists: p.assists ?? 0,
  }));
  const byPuuid = new Map(players.map((p) => [p.puuid, p]));

  const duels = (data.duels || []).map((d, idx) => {
    const kPos = d.killerPos || { x: 0, y: 0, z: 0 };
    const vPos = d.victimPos || { x: 0, y: 0, z: 0 };
    const aliveOthers = (d.aliveOthers || []).map((o) => {
      const pl = byPuuid.get(o.puuid);
      return {
        puuid: o.puuid,
        name: pl?.name || o.name || "Player",
        team: pl?.team || normTeam(o.team),
        agent: pl?.agent || o.agent || "Phoenix",
        lookId: pl?.lookId || mapAgentToLook(o.agent),
        weaponName: o.weaponName || null,
        weaponId: o.weaponName ? mapWeaponToId(o.weaponName) : null,
        hp: Number.isFinite(o.hp) ? o.hp : null,
        pos: o.pos,
        yawDeg: Number.isFinite(o.yawDeg) ? o.yawDeg : null,
        track: Array.isArray(o.track) ? o.track : null,
      };
    });
    const killerWeapon = d.killerWeapon || d.weaponName || "Vandal";
    const victimWeapon = d.victimWeapon || d.weaponName || "Vandal";
    return {
      id: d.id || `d-${idx + 1}`,
      round: Number(d.round ?? 1),
      timeMs: Number(d.timeMs ?? 0),
      killerPuuid: d.killerPuuid,
      victimPuuid: d.victimPuuid,
      weaponName: killerWeapon,
      weaponId: mapWeaponToId(killerWeapon),
      killerWeapon,
      killerWeaponId: mapWeaponToId(killerWeapon),
      victimWeapon,
      victimWeaponId: mapWeaponToId(victimWeapon),
      killerHp: Number.isFinite(d.killerHp) ? d.killerHp : null,
      victimHp: Number.isFinite(d.victimHp) ? d.victimHp : null,
      headshot: !!d.headshot,
      damageDealt: Number.isFinite(d.damageDealt) ? d.damageDealt : null,
      multikill: Number.isFinite(d.multikill) ? d.multikill : null,
      killerShots3s: Number.isFinite(d.killerShots3s) ? d.killerShots3s : null,
      victimShots3s: Number.isFinite(d.victimShots3s) ? d.victimShots3s : null,
      killerBlindedSec: Number.isFinite(d.killerBlindedSec) ? d.killerBlindedSec : null,
      victimBlindedSec: Number.isFinite(d.victimBlindedSec) ? d.victimBlindedSec : null,
      spikePlanted: !!d.spikePlanted,
      spikePos: d.spikePos || null,
      killerPos: kPos,
      victimPos: vPos,
      killerYawDeg: Number.isFinite(d.killerYawDeg) ? d.killerYawDeg : null,
      victimYawDeg: Number.isFinite(d.victimYawDeg) ? d.victimYawDeg : null,
      distanceMeters: Math.round(Math.hypot(kPos.x - vPos.x, kPos.z - vPos.z) * 10) / 10,
      aliveOthers,
      killerTrack: Array.isArray(d.killerTrack) ? d.killerTrack : null,
      victimTrack: Array.isArray(d.victimTrack) ? d.victimTrack : null,
      smokes: Array.isArray(d.smokes) ? d.smokes : null,
      flashes: Array.isArray(d.flashes) ? d.flashes : null,
      walls: Array.isArray(d.walls) ? d.walls : null,
    };
  });

  return finalizeMatch({
    source: "vrf",
    matchId: data.matchId || "",
    mapId,
    mapName,
    mode: "VRF 3D Replay",
    startedAt: "",
    parseMs: data.parseMs || 0,
    score: { Red: data.score?.Red ?? 0, Blue: data.score?.Blue ?? 0 },
    players,
    duels,
  });
}

function parseHenrikV4(data) {
  const meta = data.metadata || {};
  const mapName = meta.map?.name || meta.map || "Unknown";
  const mapId = resolveOpenAimMapId(meta.map?.name || meta.map?.id || meta.map);
  const matchId = meta.match_id || meta.matchid || "";
  const players = (data.players || []).map((p) => ({
    puuid: p.puuid,
    name: p.name || "Player",
    tag: p.tag || "",
    team: normTeam(p.team_id || p.team),
    agent: p.agent?.name || p.character || "Phoenix",
    lookId: mapAgentToLook(p.agent?.name || p.character),
    kills: p.stats?.kills ?? 0,
    deaths: p.stats?.deaths ?? 0,
    assists: p.stats?.assists ?? 0,
  }));
  const byPuuid = new Map(players.map((p) => [p.puuid, p]));

  let redScore = 0;
  let blueScore = 0;
  if (Array.isArray(data.teams)) {
    for (const t of data.teams) {
      const id = normTeam(t.team_id);
      if (id === "Red") redScore = t.rounds?.won ?? t.rounds_won ?? 0;
      if (id === "Blue") blueScore = t.rounds?.won ?? t.rounds_won ?? 0;
    }
  }

  const duels = [];
  const kills = Array.isArray(data.kills) ? data.kills : [];
  kills.forEach((k, idx) => {
    const killerPuuid = k.killer?.puuid || "";
    const victimPuuid = k.victim?.puuid || "";
    if (!killerPuuid || !victimPuuid || killerPuuid === victimPuuid) return;
    const locs = Array.isArray(k.player_locations) ? k.player_locations : [];
    const killerLoc = locs.find((l) => (l.player?.puuid || l.puuid) === killerPuuid);
    const victimLoc = locs.find((l) => (l.player?.puuid || l.puuid) === victimPuuid);
    const killerPos = riotToOpenAim(killerLoc?.location?.x, killerLoc?.location?.y);
    const victimPos = riotToOpenAim(k.location?.x ?? victimLoc?.location?.x, k.location?.y ?? victimLoc?.location?.y);
    if (!killerPos || !victimPos) return;

    const aliveOthers = locs
      .filter((l) => {
        const id = l.player?.puuid || l.puuid;
        return id && id !== killerPuuid && id !== victimPuuid;
      })
      .map((l) => {
        const id = l.player?.puuid || l.puuid;
        const pos = riotToOpenAim(l.location?.x, l.location?.y);
        const pl = byPuuid.get(id);
        return pos ? {
          puuid: id,
          name: pl?.name || l.player?.name || "Player",
          team: pl?.team || normTeam(l.player?.team),
          agent: pl?.agent || "Phoenix",
          lookId: pl?.lookId || "phoenix",
          pos,
          yawDeg: riotYawToOpenAimDeg(l.view_radians),
        } : null;
      })
      .filter(Boolean);

    const weaponName = k.weapon?.name || "Vandal";
    duels.push({
      id: `d-${idx + 1}`,
      round: Number(k.round ?? 0) + 1,
      timeMs: Number(k.time_in_round_in_ms ?? 0),
      killerPuuid,
      victimPuuid,
      weaponName,
      weaponId: mapWeaponToId(k.weapon?.name || k.weapon?.id),
      killerPos,
      victimPos,
      killerYawDeg: riotYawToOpenAimDeg(killerLoc?.view_radians),
      victimYawDeg: riotYawToOpenAimDeg(victimLoc?.view_radians),
      distanceMeters: Math.round(Math.hypot(killerPos.x - victimPos.x, killerPos.z - victimPos.z) * 10) / 10,
      aliveOthers,
    });
  });

  const roundCasts = {};
  (data.rounds || []).forEach((r, rIdx) => {
    const roundNum = Number(r.id ?? rIdx) + 1;
    for (const st of r.stats || []) {
      const pid = st.player?.puuid;
      const ac = st.ability_casts;
      if (!pid || !ac) continue;
      roundCasts[`${roundNum}:${pid}`] = {
        c: Number(ac.grenade ?? ac.c_cast ?? 0) || 0,
        q: Number(ac.ability1 ?? ac.q_cast ?? 0) || 0,
        e: Number(ac.ability2 ?? ac.e_cast ?? 0) || 0,
        x: Number(ac.ultimate ?? ac.x_cast ?? 0) || 0,
      };
    }
  });

  return finalizeMatch({
    matchId,
    mapId,
    mapName,
    mode: meta.queue?.name || meta.mode || "Competitive",
    startedAt: meta.started_at || "",
    score: { Red: redScore, Blue: blueScore },
    players,
    duels,
    roundCasts,
  });
}

function parseHenrikV2(data) {
  const meta = data.metadata || {};
  const mapName = meta.map || "Unknown";
  const mapId = resolveOpenAimMapId(meta.map);
  const matchId = meta.matchid || meta.match_id || "";
  const players = (data.players?.all_players || []).map((p) => ({
    puuid: p.puuid,
    name: p.name || "Player",
    tag: p.tag || "",
    team: normTeam(p.team),
    agent: p.character || "Phoenix",
    lookId: mapAgentToLook(p.character),
    kills: p.stats?.kills ?? 0,
    deaths: p.stats?.deaths ?? 0,
    assists: p.stats?.assists ?? 0,
  }));
  const byPuuid = new Map(players.map((p) => [p.puuid, p]));

  const redScore = data.teams?.red?.rounds_won ?? 0;
  const blueScore = data.teams?.blue?.rounds_won ?? 0;

  const duels = [];
  const kills = Array.isArray(data.kills) ? data.kills : [];
  kills.forEach((k, idx) => {
    const killerPuuid = k.killer_puuid || "";
    const victimPuuid = k.victim_puuid || "";
    if (!killerPuuid || !victimPuuid || killerPuuid === victimPuuid) return;
    const locs = Array.isArray(k.player_locations_on_kill) ? k.player_locations_on_kill : [];
    const killerLoc = locs.find((l) => l.player_puuid === killerPuuid);
    const victimLoc = locs.find((l) => l.player_puuid === victimPuuid);
    const killerPos = riotToOpenAim(killerLoc?.location?.x, killerLoc?.location?.y);
    const victimPos = riotToOpenAim(k.victim_death_location?.x ?? victimLoc?.location?.x, k.victim_death_location?.y ?? victimLoc?.location?.y);
    if (!killerPos || !victimPos) return;

    const aliveOthers = locs
      .filter((l) => l.player_puuid && l.player_puuid !== killerPuuid && l.player_puuid !== victimPuuid)
      .map((l) => {
        const pos = riotToOpenAim(l.location?.x, l.location?.y);
        const pl = byPuuid.get(l.player_puuid);
        return pos ? {
          puuid: l.player_puuid,
          name: pl?.name || l.player_display_name || "Player",
          team: pl?.team || normTeam(l.player_team),
          agent: pl?.agent || "Phoenix",
          lookId: pl?.lookId || "phoenix",
          pos,
          yawDeg: riotYawToOpenAimDeg(l.view_radians),
        } : null;
      })
      .filter(Boolean);

    const weaponName = k.damage_weapon_name || "Vandal";
    duels.push({
      id: `d-${idx + 1}`,
      round: Number(k.round ?? 0) + 1,
      timeMs: Number(k.kill_time_in_round ?? 0),
      killerPuuid,
      victimPuuid,
      weaponName,
      weaponId: mapWeaponToId(k.damage_weapon_name || k.damage_weapon_id),
      killerPos,
      victimPos,
      killerYawDeg: riotYawToOpenAimDeg(killerLoc?.view_radians),
      victimYawDeg: riotYawToOpenAimDeg(victimLoc?.view_radians),
      distanceMeters: Math.round(Math.hypot(killerPos.x - victimPos.x, killerPos.z - victimPos.z) * 10) / 10,
      aliveOthers,
    });
  });

  const roundCasts = {};
  (data.rounds || []).forEach((r, rIdx) => {
    const roundNum = rIdx + 1;
    for (const ps of r.player_stats || []) {
      const pid = ps.player_puuid;
      const ac = ps.ability_casts;
      if (!pid || !ac) continue;
      roundCasts[`${roundNum}:${pid}`] = {
        c: Number(ac.c_casts ?? ac.c_cast ?? 0) || 0,
        q: Number(ac.q_casts ?? ac.q_cast ?? 0) || 0,
        e: Number(ac.e_casts ?? ac.e_cast ?? 0) || 0,
        x: Number(ac.x_casts ?? ac.x_cast ?? 0) || 0,
      };
    }
  });

  return finalizeMatch({
    matchId,
    mapId,
    mapName,
    mode: meta.mode || "Competitive",
    startedAt: meta.game_start_patched || "",
    score: { Red: redScore, Blue: blueScore },
    players,
    duels,
    roundCasts,
  });
}

function parseRiotV1(data) {
  const info = data.matchInfo || {};
  const mapId = resolveOpenAimMapId(info.mapId);
  const mapName = (MAPS.find(([id]) => id === mapId) || [null, info.mapId || "Unknown"])[1];
  const players = (data.players || []).map((p) => ({
    puuid: p.puuid,
    name: p.gameName || "Player",
    tag: p.tagLine || "",
    team: normTeam(p.teamId),
    agent: p.characterId || "Phoenix",
    lookId: mapAgentToLook(p.characterId),
    kills: p.stats?.kills ?? 0,
    deaths: p.stats?.deaths ?? 0,
    assists: p.stats?.assists ?? 0,
  }));
  const byPuuid = new Map(players.map((p) => [p.puuid, p]));

  let redScore = 0;
  let blueScore = 0;
  for (const t of data.teams || []) {
    if (normTeam(t.teamId) === "Red") redScore = t.roundsWon ?? 0;
    if (normTeam(t.teamId) === "Blue") blueScore = t.roundsWon ?? 0;
  }

  const duels = [];
  let idx = 0;
  for (const roundRes of data.roundResults || []) {
    const roundNum = Number(roundRes.roundNum ?? 0) + 1;
    for (const ps of roundRes.playerStats || []) {
      for (const k of ps.kills || []) {
        const killerPuuid = k.killer || "";
        const victimPuuid = k.victim || "";
        if (!killerPuuid || !victimPuuid || killerPuuid === victimPuuid) continue;
        const locs = Array.isArray(k.playerLocations) ? k.playerLocations : [];
        const killerLoc = locs.find((l) => l.puuid === killerPuuid);
        const victimLoc = locs.find((l) => l.puuid === victimPuuid);
        const killerPos = riotToOpenAim(killerLoc?.location?.x, killerLoc?.location?.y);
        const victimPos = riotToOpenAim(k.victimLocation?.x ?? victimLoc?.location?.x, k.victimLocation?.y ?? victimLoc?.location?.y);
        if (!killerPos || !victimPos) continue;
        idx++;
        const aliveOthers = locs
          .filter((l) => l.puuid && l.puuid !== killerPuuid && l.puuid !== victimPuuid)
          .map((l) => {
            const pos = riotToOpenAim(l.location?.x, l.location?.y);
            const pl = byPuuid.get(l.puuid);
            return pos ? {
              puuid: l.puuid,
              name: pl?.name || "Player",
              team: pl?.team || "Unknown",
              agent: pl?.agent || "Phoenix",
              lookId: pl?.lookId || "phoenix",
              pos,
              yawDeg: riotYawToOpenAimDeg(l.viewRadians),
            } : null;
          })
          .filter(Boolean);
        const weaponId = mapWeaponToId(k.finishingDamage?.damageItem);
        const weaponName = (WEAPONS.find(([id]) => id === weaponId) || [null, "Vandal"])[1];
        duels.push({
          id: `d-${idx}`,
          round: roundNum,
          timeMs: Number(k.timeSinceRoundStartMillis ?? 0),
          killerPuuid,
          victimPuuid,
          weaponName,
          weaponId,
          killerPos,
          victimPos,
          killerYawDeg: riotYawToOpenAimDeg(killerLoc?.viewRadians),
          victimYawDeg: riotYawToOpenAimDeg(victimLoc?.viewRadians),
          distanceMeters: Math.round(Math.hypot(killerPos.x - victimPos.x, killerPos.z - victimPos.z) * 10) / 10,
          aliveOthers,
        });
      }
    }
  }

  return finalizeMatch({
    matchId: info.matchId || "",
    mapId,
    mapName,
    mode: info.queueId || "Competitive",
    startedAt: info.gameStartMillis ? new Date(info.gameStartMillis).toISOString() : "",
    score: { Red: redScore, Blue: blueScore },
    players,
    duels,
  });
}

function finalizeMatch(m) {
  m.duels.sort((a, b) => a.round - b.round || a.timeMs - b.timeMs);
  const counts = new Map();
  for (const d of m.duels) {
    counts.set(d.killerPuuid, (counts.get(d.killerPuuid) || 0) + 1);
    counts.set(d.victimPuuid, (counts.get(d.victimPuuid) || 0) + 1);
  }
  for (const p of m.players) p.duelCount = counts.get(p.puuid) || 0;
  return m;
}

export function getPlayerDuels(match, puuid, filter = "all", callouts = []) {
  if (!match || !puuid) return [];
  const byPuuid = new Map(match.players.map((p) => [p.puuid, p]));
  const out = [];
  for (const d of match.duels) {
    const isKill = d.killerPuuid === puuid;
    const isDeath = d.victimPuuid === puuid;
    if (!isKill && !isDeath) continue;
    if (filter === "kills" && !isKill) continue;
    if (filter === "deaths" && !isDeath) continue;
    const playerPos = isKill ? d.killerPos : d.victimPos;
    const enemyPos = isKill ? d.victimPos : d.killerPos;
    const playerYawDeg = isKill ? d.killerYawDeg : d.victimYawDeg;
    const enemyYawDeg = isKill ? d.victimYawDeg : d.killerYawDeg;
    const opponent = byPuuid.get(isKill ? d.victimPuuid : d.killerPuuid);
    const self = byPuuid.get(puuid);
    const nearbyEnemies = (d.aliveOthers || []).filter((o) => {
      if (self && o.team === self.team) return false;
      return Math.hypot(o.pos.x - playerPos.x, o.pos.z - playerPos.z) <= 24;
    });
    const aliveAllies = (d.aliveOthers || []).filter((o) => {
      if (!self) return false;
      return o.team === self.team;
    });
    const oppPuuid = isKill ? d.victimPuuid : d.killerPuuid;
    const roundCasts = match.roundCasts || {};
    const opponentCasts = roundCasts[`${d.round}:${oppPuuid}`] || null;
    const playerCasts = roundCasts[`${d.round}:${puuid}`] || null;
    const playerTrack = isKill ? (d.killerTrack || null) : (d.victimTrack || null);
    const enemyTrack = isKill ? (d.victimTrack || null) : (d.killerTrack || null);
    const playerWeapon = isKill ? (d.killerWeapon || d.weaponName) : (d.victimWeapon || d.weaponName);
    const enemyWeapon = isKill ? (d.victimWeapon || d.weaponName) : (d.killerWeapon || d.weaponName);
    const playerWeaponId = isKill ? (d.killerWeaponId || d.weaponId) : (d.victimWeaponId || d.weaponId);
    const enemyWeaponId = isKill ? (d.victimWeaponId || d.weaponId) : (d.killerWeaponId || d.weaponId);
    const playerHp = isKill ? d.killerHp : d.victimHp;
    const enemyHp = isKill ? d.victimHp : d.killerHp;
    const playerBlindedSec = isKill ? d.killerBlindedSec : d.victimBlindedSec;
    const enemyBlindedSec = isKill ? d.victimBlindedSec : d.killerBlindedSec;
    const playerShots3s = isKill ? d.killerShots3s : d.victimShots3s;
    const enemyShots3s = isKill ? d.victimShots3s : d.killerShots3s;
    const heightDelta = (Number.isFinite(playerPos?.y) && Number.isFinite(enemyPos?.y))
      ? Math.round((enemyPos.y - playerPos.y) * 10) / 10
      : null;
    out.push({
      ...d,
      outcome: isKill ? "kill" : "death",
      playerPos,
      enemyPos,
      playerYawDeg,
      enemyYawDeg,
      playerTrack,
      enemyTrack,
      playerWeapon,
      enemyWeapon,
      playerWeaponId,
      enemyWeaponId,
      playerHp,
      enemyHp,
      playerBlindedSec,
      enemyBlindedSec,
      playerShots3s,
      enemyShots3s,
      heightDelta,
      opponentName: opponent?.name || "Enemy",
      opponentAgent: opponent?.agent || "Phoenix",
      opponentLookId: opponent?.lookId || "phoenix",
      callout: nearestCallout(callouts, playerPos.x, playerPos.z),
      nearbyEnemies,
      aliveAllies,
      opponentCasts,
      playerCasts,
    });
  }
  return out;
}

// Resolves a single point's elevation: honors true 3D y (from .vrf) when present, snapping softly to a nearby floor.
function resolvePointY(mapData, pos) {
  const levels = mapData?.levelsAt ? mapData.levelsAt(pos.x, pos.z) : [];
  if (Number.isFinite(pos?.y)) {
    if (levels.length) {
      const closest = levels.reduce((best, v) => (Math.abs(v - pos.y) < Math.abs(best - pos.y) ? v : best), levels[0]);
      if (Math.abs(closest - pos.y) <= 0.45) return closest;
    }
    return Math.round(pos.y * 100) / 100;
  }
  return levels.length ? levels[0] : 0;
}

// Picks the best (yPlayer, yEnemy) elevation pair from walkable floors, preferring pairs with clear sight
// (or honoring exact 3D heights when loaded from a .vrf replay).
export function resolveDuelFloors(mapData, playerPos, enemyPos) {
  if (Number.isFinite(playerPos?.y) || Number.isFinite(enemyPos?.y)) {
    return {
      yPlayer: resolvePointY(mapData, playerPos),
      yEnemy: resolvePointY(mapData, enemyPos),
    };
  }
  const pLevels = mapData?.levelsAt ? mapData.levelsAt(playerPos.x, playerPos.z) : [0];
  const eLevels = mapData?.levelsAt ? mapData.levelsAt(enemyPos.x, enemyPos.z) : [0];
  const pList = pLevels.length ? pLevels : [0];
  const eList = eLevels.length ? eLevels : [0];
  if (pList.length === 1 && eList.length === 1) return { yPlayer: pList[0], yEnemy: eList[0] };

  let best = { yPlayer: pList[0], yEnemy: eList[0], score: -Infinity };
  for (const yp of pList) {
    for (const ye of eList) {
      const clear = mapData?.sight ? mapData.sight(playerPos.x, yp + 1.5, playerPos.z, enemyPos.x, ye + 1.5, enemyPos.z) : true;
      const diff = Math.abs(yp - ye);
      const score = (clear ? 100 : 0) - diff;
      if (score > best.score) best = { yPlayer: yp, yEnemy: ye, score };
    }
  }
  return { yPlayer: best.yPlayer, yEnemy: best.yEnemy };
}

// Converts a VRF pre-fight track ([t, x, y, z, yawDeg, crouch, fired, air]) into openVaim's native copycat track.
// botOrigin.y MUST be the exact snapped floor y that compile() assigns to bot.y so copycatFrames (bot.y + dy)
// reproduces true 3D world Y without vertical drift.
export function buildCopycatTrackFromVrf(rawTrack, botOrigin, startPos, mapData = null) {
  if (!Array.isArray(rawTrack) || rawTrack.length < 4) return null;
  const dx0 = startPos.x - botOrigin.x;
  const dz0 = startPos.z - botOrigin.z;
  const len = Math.hypot(dx0, dz0) || 1;
  const toward = { x: dx0 / len, z: dz0 / len };
  const side = { x: -toward.z, z: toward.x };
  const r2 = (n) => Math.round(n * 100) / 100;

  const p = [];
  for (let i = 0; i < rawTrack.length; i++) {
    const s = rawTrack[i];
    let wy = s[2];
    if (mapData?.levelsAt) {
      const lv = mapData.levelsAt(s[1], s[3]);
      if (lv.length) {
        const closest = lv.reduce((best, v) => (Math.abs(v - wy) < Math.abs(best - wy) ? v : best), lv[0]);
        if (Math.abs(closest - wy) <= 0.35) wy = closest;
      }
    }
    const dx = s[1] - botOrigin.x;
    const dy = wy - botOrigin.y;
    const dz = s[3] - botOrigin.z;
    p.push(
      r2(dx * side.x + dz * side.z),
      r2(dy),
      r2(dx * toward.x + dz * toward.z),
      s[5] ? 1 : 0,
      s[6] ? 1 : 0,
      s[7] ? 1 : 0,
    );
  }
  const lastT = Number(rawTrack[rawTrack.length - 1][0]) || ((rawTrack.length - 1) / 30);
  const hz = lastT > 0.05 ? Math.max(10, Math.min(60, Math.round((rawTrack.length - 1) / lastT))) : 30;
  return { hz, secs: r2((rawTrack.length - 1) / hz), p };
}

const WALL_COLORS = {
  sage: "#57d9d2",
  viper: "#3fb950",
  harbor: "#38bdf8",
  neon: "#38bdf8",
  phoenix: "#f97316",
  deadlock: "#94a3b8",
  iso: "#a855f7",
};

export function buildDuelDrill(match, duelView, mapData, options = {}) {
  if (!match?.mapId) throw new Error(`Map "${match?.mapName || "Unknown"}" is not available in openVaim.`);
  const swap = options.perspective === "opponent";
  const playerRawTrack = swap ? duelView.enemyTrack : duelView.playerTrack;
  const enemyRawTrack = swap ? duelView.playerTrack : duelView.enemyTrack;
  const usePrefightStart = options.startAt === "prefight" && Array.isArray(playerRawTrack) && playerRawTrack.length >= 4;

  const baseStartPos = swap ? duelView.enemyPos : duelView.playerPos;
  let startPos = usePrefightStart
    ? { x: playerRawTrack[0][1], y: playerRawTrack[0][2], z: playerRawTrack[0][3] }
    : baseStartPos;
  // Ensure player spawn is on valid walkable ground (never inside a wall/gap at rewind start).
  if (mapData?.levelsAt && !mapData.levelsAt(startPos.x, startPos.z).length) {
    let nudged = null;
    for (const r of [0.35, 0.7, 1.1]) {
      for (let a = 0; a < 8; a++) {
        const ang = (a * Math.PI) / 4;
        const tx = Math.round((startPos.x + Math.cos(ang) * r) * 100) / 100;
        const tz = Math.round((startPos.z + Math.sin(ang) * r) * 100) / 100;
        if (mapData.levelsAt(tx, tz).length) {
          nudged = { x: tx, y: startPos.y, z: tz };
          break;
        }
      }
      if (nudged) break;
    }
    startPos = nudged || baseStartPos;
  }
  const enemyPos = swap ? duelView.playerPos : duelView.enemyPos;
  const startMatchYaw = usePrefightStart
    ? playerRawTrack[0][4]
    : (swap ? duelView.enemyYawDeg : duelView.playerYawDeg);
  const { yPlayer, yEnemy } = resolveDuelFloors(mapData, startPos, enemyPos);

  const facingTarget = (options.move === "replay" && Array.isArray(enemyRawTrack) && enemyRawTrack.length >= 4 && usePrefightStart)
    ? { x: enemyRawTrack[0][1], z: enemyRawTrack[0][3] }
    : enemyPos;
  const facing = options.facing === "match" && Number.isFinite(startMatchYaw)
    ? startMatchYaw
    : yawDegBetween(startPos, facingTarget);

  // Avoid Chamber-only ability weapons as standalone primary rules.weapon (can hang non-Chamber viewmodel/audio warmup).
  const safePrimaryWeapon = (id) => (id === "headhunter" ? "sheriff" : id === "tourdeforce" ? "operator" : id);
  const matchPlayerWeapon = safePrimaryWeapon(swap ? (duelView.enemyWeaponId || duelView.weaponId) : (duelView.playerWeaponId || duelView.weaponId));
  const matchEnemyWeapon = safePrimaryWeapon(swap ? (duelView.playerWeaponId || duelView.weaponId) : (duelView.enemyWeaponId || duelView.weaponId));
  const weapon = options.weapon && options.weapon !== "match" && AVAILABLE_WEAPONS.has(options.weapon)
    ? options.weapon
    : (matchPlayerWeapon || "vandal");
  const enemyWeapon = options.weapon && options.weapon !== "match" && AVAILABLE_WEAPONS.has(options.weapon)
    ? options.weapon
    : (matchEnemyWeapon || weapon);

  const matchEnemyHp = swap ? duelView.playerHp : duelView.enemyHp;
  const primaryHp = (options.realHp !== false && Number.isFinite(matchEnemyHp) && matchEnemyHp > 0)
    ? Math.min(150, Math.max(1, Math.round(matchEnemyHp)))
    : 150;

  const drill = newDrill(match.mapId);
  const tag = duelView.outcome === "kill" ? "Kill" : "Death";
  drill.name = `R${duelView.round} ${tag} vs ${duelView.opponentAgent} (${duelView.distanceMeters}m)`.slice(0, 60);
  drill.note = `${match.mapName} · R${duelView.round} ${formatRoundTime(duelView.timeMs)} · vs ${duelView.opponentName} (${duelView.opponentAgent}) · ${duelView.playerWeapon || duelView.weaponName} vs ${duelView.enemyWeapon || duelView.weaponName}`.slice(0, 300);
  drill.start = { x: startPos.x, y: yPlayer, z: startPos.z, facing };
  drill.round = {
    goal: "score",
    time: 60,
    par: 0,
    weapon,
    auto: true,
    move: true,
    die: options.shoots && options.shoots !== "off",
    ammo: false,
    order: "together",
    atOnce: 1,
    gap: 0.6,
  };

  const floorAt = (x, z, hintY) => {
    const lv = mapData?.levelsAt ? mapData.levelsAt(x, z) : [];
    if (!lv.length) return hintY ?? 0;
    if (!Number.isFinite(hintY)) return lv[0];
    return lv.reduce((best, v) => (Math.abs(v - hintY) < Math.abs(best - hintY) ? v : best), lv[0]);
  };

  const requestedMove = options.move || (enemyRawTrack?.length >= 4 ? "replay" : "strafe");
  const botMoveMode = requestedMove === "replay" && !(enemyRawTrack?.length >= 4) ? "strafe" : requestedMove;
  const makeBot = (pos, y, lookId, delay = 0, trackSamples = null, botWeapon = enemyWeapon, botHp = 150) => {
    if (botMoveMode === "replay" && Array.isArray(trackSamples) && trackSamples.length >= 4) {
      const origin = {
        x: trackSamples[0][1],
        // Use exact floorAt() so compile()'s bot.y matches botOrigin.y (prevents vertical offset under the map).
        y: floorAt(trackSamples[0][1], trackSamples[0][3], trackSamples[0][2]),
        z: trackSamples[0][3],
      };
      const track = buildCopycatTrackFromVrf(trackSamples, origin, startPos, mapData);
      if (track) {
        const bot = newBot("copycat", origin);
        bot.look = lookId || "phoenix";
        bot.weapon = botWeapon;
        bot.shoots = options.shoots || "gold";
        bot.hp = botHp;
        bot.back = true;
        bot.backAfter = 1.0;
        bot.delay = delay;
        bot.track = track;
        bot.playback = "pingpong";
        bot.fireWhen = "sees";
        bot.replaySpeed = 1;
        return bot;
      }
    }
    const move = botMoveMode === "strafe" ? "strafe" : botMoveMode === "peek" ? "peek" : "still";
    const bot = newBot(move, { x: pos.x, y, z: pos.z });
    bot.look = lookId || "phoenix";
    bot.weapon = botWeapon;
    bot.shoots = options.shoots || "gold";
    bot.hp = botHp;
    bot.back = true;
    bot.backAfter = 1.0;
    bot.delay = delay;
    if (botMoveMode === "crouch") {
      bot.crouch = true;
    } else if (botMoveMode === "strafe") {
      bot.width = 2.6;
      bot.unpredictable = true;
    } else if (botMoveMode === "peek") {
      // Step 1.6m perpendicular to the sightline as a short peek start.
      const dx = startPos.x - pos.x;
      const dz = startPos.z - pos.z;
      const len = Math.hypot(dx, dz) || 1;
      const sx = -dz / len;
      const sz = dx / len;
      const startY = (mapData?.levelsAt?.(pos.x + sx * 1.6, pos.z + sz * 1.6)?.[0]) ?? y;
      bot.route = [
        { x: Math.round((pos.x + sx * 1.6) * 100) / 100, y: startY, z: Math.round((pos.z + sz * 1.6) * 100) / 100, wait: 0.2 },
        { x: pos.x, y, z: pos.z, wait: 1.2 },
      ];
      bot.x = bot.route[0].x;
      bot.y = bot.route[0].y;
      bot.z = bot.route[0].z;
      bot.peekStrafe = true;
    }
    return bot;
  };

  const countdownSec = options.countdown === false ? 0 : 3;
  const primaryBot = makeBot(enemyPos, yEnemy, swap ? "phoenix" : duelView.opponentLookId, countdownSec, enemyRawTrack, enemyWeapon, primaryHp);

  // Real VRF flash or user-selected flash override
  const vrfFlash = (options.replayAbilities !== false && Array.isArray(duelView.flashes) && duelView.flashes.length)
    ? duelView.flashes[0]
    : null;
  if (options.enemyFlash && options.enemyFlash !== "off") {
    const flashAgent = options.enemyFlash === "auto"
      ? (vrfFlash && AVAILABLE_FLASH_AGENTS.has(vrfFlash.agent)
        ? vrfFlash.agent
        : (AVAILABLE_FLASH_AGENTS.has(primaryBot.look) ? primaryBot.look : "phoenix"))
      : (AVAILABLE_FLASH_AGENTS.has(options.enemyFlash) ? options.enemyFlash : "phoenix");
    primaryBot.flash = {
      on: true,
      agent: flashAgent,
      curve: vrfFlash?.curve === "left" ? "left" : "right",
      wait: 0.4,
      height: 2.2,
      at: 0.6,
      target: vrfFlash?.pos ? { x: vrfFlash.pos.x, z: vrfFlash.pos.z } : null,
      bounce: "wall",
    };
  } else if (vrfFlash && options.replayAbilities !== false) {
    const flashAgent = AVAILABLE_FLASH_AGENTS.has(vrfFlash.agent) ? vrfFlash.agent : "phoenix";
    primaryBot.flash = {
      on: true,
      agent: flashAgent,
      curve: vrfFlash.curve === "left" ? "left" : "right",
      wait: 0.4,
      height: Math.max(1.2, Math.min(3.5, Math.round((vrfFlash.pos.y - yEnemy) * 10) / 10 || 2.2)),
      at: 0.5,
      target: { x: vrfFlash.pos.x, z: vrfFlash.pos.z },
      bounce: "wall",
    };
  }
  drill.items.push(primaryBot);

  if (options.includeNearby && !swap && Array.isArray(duelView.nearbyEnemies)) {
    const extras = duelView.nearbyEnemies.slice(0, 2);
    extras.forEach((other, i) => {
      const yOther = resolveDuelFloors(mapData, startPos, other.pos).yEnemy;
      const otherHp = (options.realHp !== false && Number.isFinite(other.hp) && other.hp > 0) ? Math.min(150, other.hp) : 150;
      const otherWeapon = other.weaponId || enemyWeapon;
      drill.items.push(makeBot(other.pos, yOther, other.lookId, countdownSec + 0.35 * (i + 1), other.track || null, otherWeapon, otherHp));
    });
  }

  if (options.includeAllies && !swap && Array.isArray(duelView.aliveAllies)) {
    const allies = [...duelView.aliveAllies]
      .sort((a, b) => Math.hypot(a.pos.x - startPos.x, a.pos.z - startPos.z) - Math.hypot(b.pos.x - startPos.x, b.pos.z - startPos.z))
      .slice(0, 4);
    for (const ally of allies) {
      const yAlly = resolveDuelFloors(mapData, startPos, ally.pos).yEnemy;
      let allyBot = null;
      if (botMoveMode === "replay" && Array.isArray(ally.track) && ally.track.length >= 4) {
        const origin = {
          x: ally.track[0][1],
          y: floorAt(ally.track[0][1], ally.track[0][3], ally.track[0][2]),
          z: ally.track[0][3],
        };
        if (Math.hypot(origin.x - startPos.x, origin.z - startPos.z) < 1.25) continue;
        const track = buildCopycatTrackFromVrf(ally.track, origin, startPos, mapData);
        if (track) {
          allyBot = newBot("copycat", origin);
          allyBot.track = track;
          allyBot.playback = "pingpong";
          allyBot.fireWhen = "sees";
          allyBot.delay = countdownSec;
        }
      }
      if (!allyBot) {
        if (Math.hypot(ally.pos.x - startPos.x, ally.pos.z - startPos.z) < 1.25) continue;
        allyBot = newBot("still", { x: ally.pos.x, y: yAlly, z: ally.pos.z });
        allyBot.facing = Number.isFinite(ally.yawDeg) ? ally.yawDeg : yawDegBetween(ally.pos, enemyPos);
      }
      allyBot.look = ally.lookId || "phoenix";
      allyBot.weapon = ally.weaponId || weapon;
      allyBot.shoots = "off";
      allyBot.hp = 9999;
      allyBot.back = false;
      drill.items.push(allyBot);
    }
  }

  // Real VRF smokes at their exact 3D positions
  if (options.replayAbilities !== false && Array.isArray(duelView.smokes) && duelView.smokes.length) {
    for (const sm of duelView.smokes.slice(0, 3)) {
      const sy = resolvePointY(mapData, sm.pos);
      const smoke = newSmoke({ x: sm.pos.x, y: sy, z: sm.pos.z });
      smoke.agent = "omen";
      smoke.at = 0;
      drill.items.push(smoke);
    }
  }

  // Real VRF active walls (Sage Barrier Orb segments, Viper/Harbor/Phoenix walls)
  if (options.replayAbilities !== false && Array.isArray(duelView.walls) && duelView.walls.length) {
    for (const w of duelView.walls.slice(0, 8)) {
      const wallW = Math.max(0.5, Math.min(25, Number(w.width) || 2.6));
      // Never place a wall block overlapping the player's spawn (would trap movement).
      if (Math.hypot(w.pos.x - startPos.x, w.pos.z - startPos.z) < wallW * 0.5 + 1.5) continue;
      const wy = resolvePointY(mapData, w.pos);
      const blk = newBlock("box", { x: w.pos.x, y: wy, z: w.pos.z });
      blk.w = wallW;
      blk.h = Math.max(1.0, Math.min(6, Number(w.height) || 3.2));
      blk.d = Math.max(0.2, Math.min(2, Number(w.depth) || 0.85));
      blk.turn = Number.isFinite(w.turnDeg) ? w.turnDeg : 0;
      blk.lift = 0;
      blk.color = WALL_COLORS[w.kind] || "#57d9d2";
      drill.items.push(blk);
    }
  }

  if (options.addSmoke) {
    const mx = Math.round(((startPos.x + enemyPos.x) / 2) * 100) / 100;
    const mz = Math.round(((startPos.z + enemyPos.z) / 2) * 100) / 100;
    const my = resolveDuelFloors(mapData, startPos, { x: mx, z: mz }).yEnemy;
    const smoke = newSmoke({ x: mx, y: my, z: mz });
    smoke.agent = "omen";
    smoke.at = 0;
    drill.items.push(smoke);
  }

  const levels = mapData?.standAt ? (x, z) => mapData.standAt(x, z) : null;
  const { doc, type } = compile(drill, floorAt, levels);
  // Keep copycat VRF bots moving smoothly along their real match path even while shooting
  // (drill.js defaults fireWhen:"sees" to hold:"stop", which freezes replay bots on sight).
  if (Array.isArray(doc.actors)) {
    for (const actor of doc.actors) {
      for (const b of actor.behaviors || []) {
        if (b.kind === "replay") b.hold = "move";
      }
    }
  }
  return { drill, doc, type };
}

// Built-in sample Ascent match (Riot Unreal coordinates converted from real Ascent callouts)
// so users can test the overlay and 3D duel replay immediately before adding an API key.
export function createSampleMatch() {
  const toRiot = (x, z) => ({ x: Math.round(-z * 100), y: Math.round(x * 100) });
  const players = [
    { puuid: "p-red-1", name: "TenZ", tag: "0505", team_id: "Red", agent: { name: "Jett" }, stats: { kills: 21, deaths: 12, assists: 5 } },
    { puuid: "p-red-2", name: "Sacy", tag: "BR1", team_id: "Red", agent: { name: "Sova" }, stats: { kills: 14, deaths: 13, assists: 9 } },
    { puuid: "p-red-3", name: "zekken", tag: "NA1", team_id: "Red", agent: { name: "Omen" }, stats: { kills: 18, deaths: 14, assists: 7 } },
    { puuid: "p-red-4", name: "johnqt", tag: "IGL", team_id: "Red", agent: { name: "Killjoy" }, stats: { kills: 12, deaths: 15, assists: 4 } },
    { puuid: "p-red-5", name: "Zellsis", tag: "SEN", team_id: "Red", agent: { name: "KAY/O" }, stats: { kills: 15, deaths: 14, assists: 11 } },
    { puuid: "p-blue-1", name: "aspas", tag: "LEV", team_id: "Blue", agent: { name: "Jett" }, stats: { kills: 23, deaths: 14, assists: 3 } },
    { puuid: "p-blue-2", name: "Less", tag: "LOUD", team_id: "Blue", agent: { name: "Cypher" }, stats: { kills: 16, deaths: 15, assists: 5 } },
    { puuid: "p-blue-3", name: "Chronicle", tag: "FNC", team_id: "Blue", agent: { name: "Sova" }, stats: { kills: 15, deaths: 16, assists: 8 } },
    { puuid: "p-blue-4", name: "Boaster", tag: "EU", team_id: "Blue", agent: { name: "Omen" }, stats: { kills: 9, deaths: 17, assists: 10 } },
    { puuid: "p-blue-5", name: "Alfajer", tag: "TR", team_id: "Blue", agent: { name: "Reyna" }, stats: { kills: 19, deaths: 15, assists: 4 } },
  ];

  const duelSpecs = [
    // round, timeMs, killer, victim, weapon, killerXZ, victimXZ, extraOthersXZ (allies + enemies)
    [0, 22400, "p-red-1", "p-blue-1", "Ghost", [-46.8, -53.0], [-65.5, -59.5], [[-59.2, -40.2, "p-blue-3"], [-35.0, -47.0, "p-red-2"], [-41.0, -30.0, "p-red-3"]]],
    [1, 31200, "p-blue-5", "p-red-1", "Spectre", [-72.5, -11.2], [-45.5, -12.5], [[-59.0, -11.5, "p-blue-4"], [-42.0, 2.0, "p-red-2"]]],
    [2, 18900, "p-red-1", "p-blue-2", "Vandal", [-58.2, 19.6], [-74.8, 23.2], [[-77.2, 43.5, "p-blue-4"], [-45.0, 17.0, "p-red-5"]]],
    [3, 41500, "p-blue-1", "p-red-1", "Vandal", [-81.2, -40.0], [-59.0, -39.5], [[-66.0, -61.0, "p-blue-2"], [-50.0, -33.0, "p-red-3"]]],
    [4, 27800, "p-red-1", "p-blue-3", "Vandal", [-41.5, -23.0], [-59.4, -11.4], [[-30.0, -25.0, "p-red-4"]]],
    [5, 36200, "p-blue-4", "p-red-1", "Phantom", [-72.6, -18.0], [-51.2, -33.5], [[-73.5, -11.0, "p-blue-5"], [-43.0, -22.0, "p-red-2"]]],
    [6, 19400, "p-red-1", "p-blue-5", "Operator", [-30.5, -45.0], [-47.2, -53.4], [[-59.3, -39.8, "p-blue-1"], [-22.0, -28.0, "p-red-3"]]],
    [8, 48100, "p-blue-2", "p-red-1", "Phantom", [-76.8, 42.5], [-58.5, 20.1], [[-44.0, 15.0, "p-red-4"]]],
    [10, 25300, "p-red-1", "p-blue-1", "Vandal", [-66.0, -61.2], [-81.5, -60.8], [[-75.5, -37.8, "p-blue-3"], [-59.0, -40.0, "p-red-5"]]],
    [12, 33700, "p-blue-1", "p-red-1", "Vandal", [-46.2, -12.0], [-73.2, -11.0], [[-42.5, 6.2, "p-blue-5"], [-72.0, -18.0, "p-red-4"]]],
  ];

  const kills = duelSpecs.map(([round, timeMs, killer, victim, weapon, kXZ, vXZ, extras]) => {
    const kRiot = toRiot(kXZ[0], kXZ[1]);
    const vRiot = toRiot(vXZ[0], vXZ[1]);
    const yawK = Math.atan2(vRiot.y - kRiot.y, vRiot.x - kRiot.x);
    const yawV = Math.atan2(kRiot.y - vRiot.y, kRiot.x - vRiot.x);
    return {
      round,
      time_in_round_in_ms: timeMs,
      killer: { puuid: killer },
      victim: { puuid: victim },
      weapon: { name: weapon },
      location: vRiot,
      player_locations: [
        { player: { puuid: killer }, location: kRiot, view_radians: yawK },
        { player: { puuid: victim }, location: vRiot, view_radians: yawV },
        ...extras.map(([ex, ez, pid]) => ({
          player: { puuid: pid },
          location: toRiot(ex, ez),
          view_radians: yawV,
        })),
      ],
    };
  });

  return parseMatchData({
    data: {
      metadata: {
        match_id: "sample-ascent-demo-0000-000000000001",
        map: { name: "Ascent" },
        queue: { name: "Competitive (Sample)" },
        started_at: new Date().toISOString(),
      },
      teams: [
        { team_id: "Red", rounds: { won: 13 } },
        { team_id: "Blue", rounds: { won: 10 } },
      ],
      players,
      kills,
    },
  });
}
