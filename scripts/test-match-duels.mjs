import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  extractMatchId,
  resolveOpenAimMapId,
  riotToOpenAim,
  riotYawToOpenAimDeg,
  parseMatchData,
  getPlayerDuels,
  buildDuelDrill,
  buildCopycatTrackFromVrf,
  createSampleMatch,
} from "../app/studio/match-duels-core.js";
import { loadMap } from "../app/studio/map-data.js";

const MAPS_DIR = path.resolve("app/site/aim-maps");
const nodeLoad = async (url) => {
  const file = path.join(MAPS_DIR, path.basename(url));
  return JSON.parse(fs.readFileSync(file, "utf-8"));
};

test("extractMatchId parses Tracker.gg URLs and raw UUIDs", () => {
  assert.equal(
    extractMatchId("https://tracker.gg/valorant/match/e53ada83-3de8-4725-b10a-e216933fe5c8"),
    "e53ada83-3de8-4725-b10a-e216933fe5c8"
  );
  assert.equal(
    extractMatchId("E53ADA83-3DE8-4725-B10A-E216933FE5C8"),
    "e53ada83-3de8-4725-b10a-e216933fe5c8"
  );
  assert.equal(extractMatchId("not-a-match"), "");
});

test("resolveOpenAimMapId and riotToOpenAim align with Ascent minimap UV", () => {
  assert.equal(resolveOpenAimMapId("Ascent"), "ascent");
  assert.equal(resolveOpenAimMapId("/Game/Maps/Bonsai/Bonsai"), "bonsai");
  assert.equal(resolveOpenAimMapId("Haven"), "triad");
  assert.equal(resolveOpenAimMapId("Breeze"), null);

  const mini = JSON.parse(fs.readFileSync(path.join(MAPS_DIR, "ascent.minimap.json"), "utf-8"));
  const riotX = 6154;
  const riotY = -6626;
  const pos = riotToOpenAim(riotX, riotY);
  const uFromOpenAim = pos.x * mini.transform.scaleU + mini.transform.offsetU;
  const vFromOpenAim = pos.z * mini.transform.scaleV + mini.transform.offsetV;
  const uFromRiot = riotY * 0.00007 + 0.813895;
  const vFromRiot = riotX * -0.00007 + 0.573242;
  assert.ok(Math.abs(uFromOpenAim - uFromRiot) < 1e-6);
  assert.ok(Math.abs(vFromOpenAim - vFromRiot) < 1e-6);
  assert.equal(riotYawToOpenAimDeg(0), 0);
  assert.equal(riotYawToOpenAimDeg(Math.PI / 2), -90);
});

test("parseMatchData handles HenrikDev v2 and Riot v1 payloads", () => {
  const v2 = parseMatchData({
    data: {
      metadata: { matchid: "e53ada83-3de8-4725-b10a-e216933fe5c8", map: "Split", mode: "Competitive" },
      teams: { red: { rounds_won: 13 }, blue: { rounds_won: 9 } },
      players: {
        all_players: [
          { puuid: "a", name: "Alice", tag: "EUW", team: "Red", character: "Jett", stats: { kills: 1, deaths: 0, assists: 0 } },
          { puuid: "b", name: "Bob", tag: "EUW", team: "Blue", character: "Omen", stats: { kills: 0, deaths: 1, assists: 0 } },
        ],
      },
      kills: [
        {
          round: 2,
          kill_time_in_round: 21000,
          killer_puuid: "a",
          victim_puuid: "b",
          damage_weapon_name: "Phantom",
          victim_death_location: { x: 1000, y: -2000 },
          player_locations_on_kill: [
            { player_puuid: "a", location: { x: 1500, y: -2500 }, view_radians: 0.5 },
            { player_puuid: "b", location: { x: 1000, y: -2000 }, view_radians: -2.5 },
          ],
        },
      ],
    },
  });
  assert.equal(v2.mapId, "bonsai");
  assert.equal(v2.duels.length, 1);
  assert.equal(v2.duels[0].weaponId, "phantom");
  assert.equal(v2.duels[0].round, 3);

  const riot = parseMatchData({
    matchInfo: { matchId: "e53ada83-3de8-4725-b10a-e216933fe5c8", mapId: "/Game/Maps/Triad/Triad", queueId: "competitive" },
    teams: [{ teamId: "Red", roundsWon: 13 }, { teamId: "Blue", roundsWon: 11 }],
    players: [
      { puuid: "a", gameName: "Alice", tagLine: "1", teamId: "Red", characterId: "Reyna", stats: { kills: 1, deaths: 0, assists: 0 } },
      { puuid: "b", gameName: "Bob", tagLine: "2", teamId: "Blue", characterId: "Sova", stats: { kills: 0, deaths: 1, assists: 0 } },
    ],
    roundResults: [
      {
        roundNum: 0,
        playerStats: [
          {
            kills: [
              {
                killer: "a",
                victim: "b",
                timeSinceRoundStartMillis: 15000,
                victimLocation: { x: 2000, y: -3000 },
                finishingDamage: { damageItem: "9c82e19d-4575-0200-1a81-3eacf00cf872" },
                playerLocations: [
                  { puuid: "a", location: { x: 2400, y: -3100 }, viewRadians: 0.1 },
                  { puuid: "b", location: { x: 2000, y: -3000 }, viewRadians: 3.1 },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(riot.mapId, "triad");
  assert.equal(riot.duels.length, 1);
  assert.equal(riot.duels[0].weaponId, "vandal");
});

test("createSampleMatch + buildDuelDrill compiles valid schemaVersion 2 Ascent scenes", async () => {
  const match = createSampleMatch();
  const mapData = await loadMap("ascent", nodeLoad);
  const mini = await nodeLoad("/aim-maps/ascent.minimap.json");

  const duels = getPlayerDuels(match, "p-red-1", "all", mini.callouts);
  assert.ok(duels.length >= 8);
  const deaths = getPlayerDuels(match, "p-red-1", "deaths", mini.callouts);
  assert.ok(deaths.length > 0 && deaths.every((d) => d.outcome === "death"));

  const { drill, doc } = buildDuelDrill(match, duels[0], mapData, {
    move: "strafe",
    shoots: "gold",
    includeNearby: true,
    includeAllies: true,
    enemyFlash: "auto",
    addSmoke: true,
    weapon: "match",
  });
  assert.equal(doc.schemaVersion, 2);
  assert.equal(doc.environment.map, "ascent");
  assert.ok(
    doc.playerSpawn.position &&
      Number.isFinite(doc.playerSpawn.position.x) &&
      Number.isFinite(doc.playerSpawn.position.y) &&
      Number.isFinite(doc.playerSpawn.position.z)
  );
  assert.ok(doc.spawners.length >= 1 || doc.actors.length >= 1);
  assert.ok(duels[0].aliveAllies.length >= 1);
  assert.ok(Array.isArray(doc.props) && doc.props.some((p) => p.kind === "smoke"));
  assert.equal(
    drill.items.filter((i) => i.kind === "bot").length,
    1 + Math.min(2, duels[0].nearbyEnemies.length) + Math.min(4, duels[0].aliveAllies.length)
  );
  assert.equal(drill.items[0].delay, 3);
  const instant = buildDuelDrill(match, duels[0], mapData, { countdown: false });
  assert.equal(instant.drill.items[0].delay, 0);
});

test("parseMatchData + buildDuelDrill supports openaim-vrf-v1 with 3D height, copycat tracks, smokes & flashes", async () => {
  const vrfRaw = {
    format: "openaim-vrf-v1",
    matchId: "e53ada83-3de8-4725-b10a-e216933fe5c8",
    mapRaw: "/Game/Maps/Rook/Rook",
    mapName: "Rook",
    parseMs: 4200,
    score: { Red: 1, Blue: 12 },
    players: [
      { puuid: "p1", name: "Phoenix", tag: "Blue", team: "Blue", agent: "Phoenix", kills: 1, deaths: 0, assists: 0 },
      { puuid: "p2", name: "Clove", tag: "Red", team: "Red", agent: "Clove", kills: 0, deaths: 1, assists: 0 },
      { puuid: "p3", name: "Sage", tag: "Blue", team: "Blue", agent: "Sage", kills: 0, deaths: 0, assists: 0 },
    ],
    duels: [
      {
        id: "d-1",
        round: 1,
        timeMs: 15800,
        killerPuuid: "p1",
        victimPuuid: "p2",
        weaponName: "Ghost",
        killerPos: { x: -14.74, y: 5.22, z: -33.8 },
        victimPos: { x: 5.0, y: 4.0, z: -43.49 },
        killerYawDeg: -63.4,
        victimYawDeg: 116.7,
        aliveOthers: [
          { puuid: "p3", name: "Sage", team: "Blue", agent: "Sage", pos: { x: -24.75, y: 7.15, z: -1.07 }, yawDeg: 86.7 },
        ],
        killerTrack: [
          [0, -19.4, 6.0, -33.4, -70, 0, 0, 0],
          [0.5, -18.0, 5.8, -33.5, -68, 0, 0, 0],
          [1.0, -16.5, 5.5, -33.7, -65, 1, 0, 0],
          [1.5, -14.74, 5.22, -33.8, -63.4, 0, 1, 0],
        ],
        victimTrack: [
          [0, 10.8, 4.0, -42.9, 85, 0, 0, 0],
          [0.5, 9.0, 4.0, -43.1, 95, 0, 0, 0],
          [1.0, 7.0, 4.0, -43.3, 108, 0, 1, 0],
          [1.5, 5.0, 4.0, -43.49, 116.7, 0, 1, 0],
        ],
        killerWeapon: "Vandal",
        victimWeapon: "Phantom",
        killerHp: 150,
        victimHp: 82,
        spikePlanted: true,
        spikePos: { x: -18.0, y: 5.8, z: -34.5 },
        smokes: [{ agent: "clove", pos: { x: -33.05, y: 6.75, z: -38.9 }, ageSec: 6.0 }],
        flashes: [{ agent: "phoenix", curve: "left", casterPuuid: "p1", pos: { x: -5.0, y: 6.5, z: -38.0 }, secondsBeforeKill: 1.2 }],
        walls: [{ kind: "sage", pos: { x: -8.99, y: 6.96, z: 40.1 }, width: 2.6, height: 3.2, depth: 0.85, turnDeg: -84.3 }],
      },
    ],
  };

  const parsed = parseMatchData(vrfRaw);
  assert.equal(parsed.source, "vrf");
  assert.equal(parsed.mapId, "rook");
  assert.equal(parsed.mapName, "Corrode");

  const mapData = await loadMap("rook", nodeLoad);
  const mini = await nodeLoad("/aim-maps/rook.minimap.json");
  const duels = getPlayerDuels(parsed, "p1", "all", mini.callouts);
  assert.equal(duels.length, 1);
  assert.ok(duels[0].enemyTrack.length === 4);
  assert.equal(duels[0].playerWeaponId, "vandal");
  assert.equal(duels[0].enemyWeaponId, "phantom");
  assert.equal(duels[0].enemyHp, 82);

  const track = buildCopycatTrackFromVrf(duels[0].enemyTrack, { x: 10.8, y: 4.0, z: -42.9 }, duels[0].playerPos);
  assert.ok(track && track.p.length === 4 * 6);

  const { drill, doc } = buildDuelDrill(parsed, duels[0], mapData, {
    move: "replay",
    startAt: "prefight",
    realHp: true,
    shoots: "gold",
    includeAllies: true,
    replayAbilities: true,
  });
  assert.equal(doc.schemaVersion, 2);
  assert.equal(doc.environment.map, "rook");
  assert.equal(drill.items[0].move, "copycat");
  assert.equal(drill.items[0].hp, 82);
  assert.equal(drill.items[0].weapon, "phantom");
  assert.equal(drill.round.weapon, "vandal");
  assert.equal(drill.start.x, -19.4); // rewound to pre-fight start
  assert.ok(doc.actors.some((a) => a.behaviors.some((b) => b.kind === "replay" && b.hold === "move")));
  assert.ok(Array.isArray(doc.props) && doc.props.some((p) => p.kind === "smoke"));
  assert.ok(Array.isArray(doc.blocks) && doc.blocks.length >= 1); // Sage wall block compiled
  assert.ok(drill.items[0].flash && drill.items[0].flash.on && drill.items[0].flash.agent === "phoenix");
});

test("end-to-end vrf-extractor on real 13.11 .vrf file (when available locally)", async (t) => {
  const extractor = path.resolve("app/tools/vrf-extractor/publish/vrf-extractor.exe");
  const sampleVrf = path.join(process.env.LOCALAPPDATA || "", "VALORANT", "Saved", "Demos", "e53ada83-3de8-4725-b10a-e216933fe5c8.vrf");
  if (!fs.existsSync(extractor) || !fs.existsSync(sampleVrf)) {
    t.skip("Local vrf-extractor.exe or sample .vrf not present");
    return;
  }
  const tmpOut = path.join(os.tmpdir(), `openaim-vrf-test-${Date.now()}.json`);
  try {
    execFileSync(extractor, [sampleVrf, tmpOut], { timeout: 120000 });
    const raw = JSON.parse(fs.readFileSync(tmpOut, "utf-8"));
    const match = parseMatchData(raw);
    assert.equal(match.source, "vrf");
    assert.equal(match.mapId, "rook");
    assert.equal(match.players.length, 10);
    assert.ok(match.duels.length >= 90);

    const mapData = await loadMap("rook", nodeLoad);
    const mini = await nodeLoad("/aim-maps/rook.minimap.json");
    const duels = getPlayerDuels(match, match.players[0].puuid, "all", mini.callouts);
    assert.ok(duels.length > 0);
    const { doc } = buildDuelDrill(match, duels[0], mapData, { move: "replay", replayAbilities: true, includeAllies: true });
    assert.equal(doc.schemaVersion, 2);
    assert.equal(doc.environment.map, "rook");
    assert.ok(doc.actors.some((a) => a.behaviors.some((b) => b.kind === "replay")));
  } finally {
    if (fs.existsSync(tmpOut)) fs.rmSync(tmpOut, { force: true });
  }
});
