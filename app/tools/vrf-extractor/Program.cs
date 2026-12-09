using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Replay.Models.Events;
using Replay.Models.Unreal;
using Replay.Valorant;
using Replay.Valorant.Combat;
using Replay.Valorant.Events;
using Replay.Valorant.Events.Combat;
using Replay.Valorant.Events.Flashes;
using Replay.Valorant.Events.Movement;
using Replay.Valorant.Events.Nearsights;
using Replay.Valorant.Events.Rounds;
using Replay.Valorant.Events.Walls;
using Replay.Valorant.GameState;

if (args.Length < 1)
{
    Console.Error.WriteLine("Usage: vrf-extractor <input.vrf> [output.json]");
    return 2;
}

string inputPath = args[0];
string? outputPath = args.Length >= 2 ? args[1] : null;

if (!File.Exists(inputPath))
{
    Console.Error.WriteLine($"File not found: {inputPath}");
    return 1;
}

try
{
    var sw = Stopwatch.StartNew();
    var collector = new MatchCollector();
    var enricher = new ValorantEventEnricher(collector);
    var reader = new ValorantReplayReader(eventSink: enricher);

    ValorantReplayReadResult result;
    using (var stream = File.OpenRead(inputPath))
    {
        result = reader.Read(stream);
    }
    enricher.Complete();
    sw.Stop();

    var output = collector.BuildMatch(result, sw.ElapsedMilliseconds);
    var jsonOpts = new JsonSerializerOptions
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        WriteIndented = false,
    };
    string json = JsonSerializer.Serialize(output, jsonOpts);

    if (!string.IsNullOrEmpty(outputPath))
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outputPath))!);
        File.WriteAllText(outputPath, json);
        Console.WriteLine($"OK {output.MapName} {output.Duels.Count} duels in {sw.ElapsedMilliseconds}ms");
    }
    else
    {
        Console.WriteLine(json);
    }
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine($"vrf-extractor error: {ex.Message}");
    return 1;
}

readonly record struct MoveSample(float T, double X, double Y, double Z, double Yaw, bool Crouch);
readonly record struct ShotSample(float T, string Weapon);
readonly record struct BlindSample(float T, float DurationSec, string Kind);
readonly record struct DamageSample(float T, uint VictimPs, uint KillerPs, float Damage, string Region, bool Lethal);

sealed class SmokeInstance
{
    public uint ActorId;
    public string Agent = "omen";
    public double X, Y, Z;
    public float SpawnT;
    public float CloseT = float.PositiveInfinity;
}

sealed class FlashInstance
{
    public uint ActorId;
    public string Agent = "phoenix";
    public string Curve = "right";
    public uint? CasterPs;
    public float CastT;
    public float ExplodeT;
    public double CastX, CastY, CastZ;
    public bool HasCastPos;
    public double ExplodeX, ExplodeY, ExplodeZ;
    public bool HasExplodePos;
}

sealed class WallInstance
{
    public uint ActorId;
    public string Kind = "sage";
    public double X, Y, Z;
    public double YawDeg;
    public double Width = 2.6;
    public double Height = 3.2;
    public double Depth = 0.85;
    public bool HasEndpoints;
    public double StartX, StartY, StartZ;
    public double EndX, EndY, EndZ;
    public float SpawnT;
    public float DestroyT = float.PositiveInfinity;
}

sealed class RawKill
{
    public float TimeSec;
    public int Round;
    public float RoundLiveSec;
    public uint KillerChar;
    public uint VictimChar;
    public uint KillerPs;
    public uint VictimPs;
    public int Multikill;
    public string KillerWeapon = "Vandal";
    public string VictimWeapon = "Vandal";
    public int KillerHp = 150;
    public int VictimHpBefore = 150;
    public bool SpikePlanted;
    public (double x, double y, double z)? SpikePosCm;
    public HashSet<uint> AlivePsSnapshot = new();
}

sealed class MatchCollector : IReplayEventSink
{
    private static readonly Dictionary<string, string> AgentUuidMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["e370fa57-4757-3604-3648-499e1f642d3f"] = "Gekko",
        ["dade69b4-4f5a-8528-247b-219e5a1facd6"] = "Fade",
        ["5f8d3a7f-467b-97f3-062c-13acf203c006"] = "Breach",
        ["cc8b64c8-4b25-4ff9-6e7f-37b4da43d235"] = "Deadlock",
        ["b444168c-4e35-8076-db47-ef9bf368f384"] = "Tejo",
        ["f94c3b30-42be-e959-889c-5aa313dba261"] = "Raze",
        ["22697a3d-45bf-8dd7-4fec-84a9e28c69d7"] = "Chamber",
        ["601dbbe7-43ce-be57-2a40-4abd24953621"] = "KAY/O",
        ["6f2a04ca-43e0-be17-7f36-b3908627744d"] = "Skye",
        ["117ed9e3-49f3-6512-3ccf-0cada7e3823b"] = "Cypher",
        ["320b2a48-4d9b-a075-30f1-1f93a9b638fa"] = "Sova",
        ["1e58de9c-4950-5125-93e9-a0aee9f98746"] = "Killjoy",
        ["95b78ed7-4637-86d9-7e41-71ba8c293152"] = "Harbor",
        ["efba5359-4016-a1e5-7626-b1ae76895940"] = "Vyse",
        ["707eab51-4836-f488-046a-cda6bf494859"] = "Viper",
        ["eb93336a-449b-9c1b-0a54-a891f7921d69"] = "Phoenix",
        ["41fb69c1-4189-7b37-f117-bcaf1e96f1bf"] = "Astra",
        ["9f0d8ba9-4140-b941-57d3-a7ad57c6b417"] = "Brimstone",
        ["0e38b510-41a8-5780-5e8f-568b2a4f2d6c"] = "Iso",
        ["1dbf2edd-4729-0984-3115-daa5eed44993"] = "Clove",
        ["bb2a4828-46eb-8cd1-e765-15848195d751"] = "Neon",
        ["7f94d92c-4234-0a36-9646-3a87eb8b5c89"] = "Yoru",
        ["df1cb487-4902-002e-5c17-d28e83e78588"] = "Waylay",
        ["569fdd95-4d10-43ab-ca70-79becc718b46"] = "Sage",
        ["a3bfb853-43b2-7238-a4f1-ad90e9e46bcc"] = "Reyna",
        ["8e253930-4c05-31dd-1b6c-968525494517"] = "Omen",
        ["add6443a-41bd-e414-f6ad-e58d267f4e95"] = "Jett",
    };

    private static readonly Dictionary<Type, PropertyInfo?> CrouchPropCache = new();

    private string _matchId = "";
    private int _currentRound = 0;
    private float _roundLiveSec = 0f;
    private bool _inLiveRound = false;
    private bool _spikePlanted = false;
    private (double x, double y, double z)? _spikePosCm;
    private readonly List<(int round, float liveSec, float endSec)> _rounds = new();

    private readonly Dictionary<uint, string> _psToSubject = new();
    private readonly Dictionary<uint, int> _psToPlayerId = new();
    private readonly Dictionary<uint, uint> _charToPs = new();
    private readonly Dictionary<uint, bool> _charCrouch = new();
    private readonly Dictionary<uint, float> _psDamageTakenInRound = new();
    private readonly Dictionary<uint, int> _psArmorInRound = new();
    private readonly Dictionary<uint, List<MoveSample>> _psMoves = new();
    private readonly Dictionary<uint, List<ShotSample>> _psShots = new();
    private readonly Dictionary<uint, List<BlindSample>> _psBlinds = new();
    private readonly List<DamageSample> _damages = new();
    private readonly Dictionary<uint, (double x, double y, double z)> _round1Spawn = new();
    private readonly HashSet<uint> _deadInRound = new();
    private readonly Dictionary<uint, SmokeInstance> _smokesByActor = new();
    private readonly List<SmokeInstance> _allSmokes = new();
    private readonly Dictionary<uint, FlashInstance> _flashesByActor = new();
    private readonly List<FlashInstance> _allFlashes = new();
    private readonly Dictionary<uint, WallInstance> _wallsByActor = new();
    private readonly List<WallInstance> _allWalls = new();
    private readonly List<RawKill> _kills = new();
    private readonly List<HashSet<uint>> _roundEndSurvivors = new();

    public void Emit(ReplayEvent e)
    {
        switch (e)
        {
            case ValorantRoundPhaseChanged rp:
                OnRoundPhase(rp);
                break;
            case ExportGroupReceived eg:
                OnExportGroup(eg);
                break;
            case RemoteCharacterMovementReceived mv:
                OnMove(mv);
                break;
            case ValorantShotReceived sh:
                OnShot(sh);
                break;
            case ActorSpawned sp:
                OnActorSpawned(sp);
                break;
            case ActorClosed cl:
                OnActorClosed(cl);
                break;
            case ValorantFlashCast fc:
                OnFlashCast(fc);
                break;
            case ValorantFlashExploded fe:
                OnFlashExploded(fe);
                break;
            case ValorantFlashPlayerHit fh:
                OnFlashHit(fh);
                break;
            case ValorantNearsightCast nc:
                OnNearsightCast(nc);
                break;
            case ValorantNearsightActivated na:
                OnNearsightActivated(na);
                break;
            case ValorantNearsightPlayerHit nh:
                OnNearsightHit(nh);
                break;
            case ValorantWallPlaced wp:
                OnWallPlaced(wp);
                break;
            case ValorantWallSegmentSpawned ws:
                OnWallSegmentSpawned(ws);
                break;
            case ValorantWallSegmentDestroyed wsd:
                OnWallSegmentDestroyed(wsd);
                break;
            case ValorantWallDestroyed wd:
                OnWallDestroyed(wd);
                break;
            case RpcReceived rpc:
                OnRpc(rpc);
                break;
        }
    }

    private void OnRoundPhase(ValorantRoundPhaseChanged rp)
    {
        string phase = rp.Phase.ToString();
        if (phase.Contains("BuyPhase", StringComparison.OrdinalIgnoreCase))
        {
            _deadInRound.Clear();
            _psDamageTakenInRound.Clear();
            _psArmorInRound.Clear();
            _spikePlanted = false;
            _spikePosCm = null;
            _inLiveRound = false;
        }
        else if (phase.Contains("RoundLive", StringComparison.OrdinalIgnoreCase))
        {
            _currentRound++;
            _roundLiveSec = rp.TimeSeconds;
            _inLiveRound = true;
            _deadInRound.Clear();
            _psDamageTakenInRound.Clear();
            _spikePlanted = false;
            _rounds.Add((_currentRound, rp.TimeSeconds, float.PositiveInfinity));
        }
        else if (phase.Contains("RoundEnded", StringComparison.OrdinalIgnoreCase) && _inLiveRound)
        {
            _inLiveRound = false;
            if (_rounds.Count > 0)
            {
                var last = _rounds[^1];
                _rounds[^1] = (last.round, last.liveSec, rp.TimeSeconds);
            }
            var survivors = new HashSet<uint>(_psToSubject.Keys.Where(ps => !_deadInRound.Contains(ps)));
            _roundEndSurvivors.Add(survivors);
        }
    }

    private void OnExportGroup(ExportGroupReceived eg)
    {
        if (eg.Payload is BombGameStateDescriptor gs)
        {
            if (!string.IsNullOrEmpty(gs.MatchID)) _matchId = gs.MatchID;
            // BombState == 2 is Planted in VALORANT BombGameState
            if (gs.BombState == 2) _spikePlanted = true;
        }
        else if (eg.Payload is BombPlayerStateDescriptor ps)
        {
            if (!string.IsNullOrEmpty(ps.Subject)) _psToSubject[eg.ActorNetGuid] = ps.Subject;
            if (ps.PlayerId != 0) _psToPlayerId[eg.ActorNetGuid] = ps.PlayerId;
            if (ps.SpawnedCharacter.NetGuid != 0) _charToPs[ps.SpawnedCharacter.NetGuid] = eg.ActorNetGuid;
            if (ps.PossessedCharacter.NetGuid != 0) _charToPs[ps.PossessedCharacter.NetGuid] = eg.ActorNetGuid;
        }
        else if (eg.Payload is ChildDamageSectionComponentDescriptor dmgSec)
        {
            if (_charToPs.TryGetValue(eg.ActorNetGuid, out uint psGuid) && dmgSec.MaximumLife > 0 && dmgSec.MaximumLife <= 60f)
            {
                _psArmorInRound[psGuid] = Math.Max(_psArmorInRound.GetValueOrDefault(psGuid), (int)Math.Round(dmgSec.MaximumLife));
            }
        }
        else if (eg.Payload != null)
        {
            var t = eg.Payload.GetType();
            if (!CrouchPropCache.TryGetValue(t, out var prop))
            {
                prop = t.GetProperty("CrouchHeld", BindingFlags.Public | BindingFlags.Instance);
                CrouchPropCache[t] = prop;
            }
            if (prop != null && prop.PropertyType == typeof(bool))
            {
                bool crouched = (bool)(prop.GetValue(eg.Payload) ?? false);
                _charCrouch[eg.ActorNetGuid] = crouched;
            }
        }
    }

    private void OnMove(RemoteCharacterMovementReceived mv)
    {
        uint charGuid = mv.ShooterCharacterNetGuidValue;
        if (!_charToPs.TryGetValue(charGuid, out uint psGuid)) return;

        var pos = mv.Move.Position;
        if (double.IsNaN(pos.X) || double.IsNaN(pos.Y) || double.IsNaN(pos.Z)) return;

        if (!_round1Spawn.ContainsKey(psGuid) && mv.TimeSeconds > 1f && mv.TimeSeconds < 42f)
        {
            _round1Spawn[psGuid] = (pos.X, pos.Y, pos.Z);
        }

        if (!_psMoves.TryGetValue(psGuid, out var list))
        {
            list = new List<MoveSample>(4096);
            _psMoves[psGuid] = list;
        }

        if (list.Count > 0 && mv.TimeSeconds - list[^1].T < 0.015f)
            return;

        bool crouch = _charCrouch.GetValueOrDefault(charGuid, false);
        list.Add(new MoveSample(mv.TimeSeconds, pos.X, pos.Y, pos.Z, mv.Move.Yaw, crouch));
    }

    private void OnShot(ValorantShotReceived sh)
    {
        if (sh.Shot.FiringPlayerState is not { NetGuid: > 0 } fps) return;
        string weapon = sh.Shot.Equippable?.Name ?? "";
        if (string.IsNullOrEmpty(weapon)) return;
        if (!_psShots.TryGetValue(fps.NetGuid, out var list))
        {
            list = new List<ShotSample>(256);
            _psShots[fps.NetGuid] = list;
        }
        list.Add(new ShotSample(sh.TimeSeconds, weapon));
    }

    private void OnActorSpawned(ActorSpawned sp)
    {
        string path = sp.ArchetypePath ?? sp.ActorPath ?? sp.ReplicationClassPath ?? "";
        if (string.IsNullOrEmpty(path) || sp.Location is not { } loc) return;

        if (path.Contains("TimedBomb", StringComparison.OrdinalIgnoreCase))
        {
            var cmBomb = NormalizeCm(loc);
            if (Math.Abs(cmBomb.x) > 1 || Math.Abs(cmBomb.y) > 1)
                _spikePosCm = cmBomb;
        }

        bool isSmoke =
            (path.Contains("Smoke", StringComparison.OrdinalIgnoreCase) ||
             path.Contains("Nebula", StringComparison.OrdinalIgnoreCase) ||
             path.Contains("Cloudburst", StringComparison.OrdinalIgnoreCase) ||
             path.Contains("DarkCover", StringComparison.OrdinalIgnoreCase)) &&
            !path.Contains("Ability_", StringComparison.OrdinalIgnoreCase) &&
            !path.Contains("Equippable", StringComparison.OrdinalIgnoreCase);

        if (!isSmoke) return;

        var cm = NormalizeCm(loc);
        if (Math.Abs(cm.x) < 1 && Math.Abs(cm.y) < 1 && Math.Abs(cm.z) < 1) return;

        string agent = InferSmokeAgent(path);
        var sm = new SmokeInstance
        {
            ActorId = sp.ActorNetGuid,
            Agent = agent,
            X = cm.x,
            Y = cm.y,
            Z = cm.z,
            SpawnT = sp.TimeSeconds,
        };
        _smokesByActor[sp.ActorNetGuid] = sm;
        _allSmokes.Add(sm);
    }

    private void OnActorClosed(ActorClosed cl)
    {
        if (_smokesByActor.TryGetValue(cl.ActorNetGuid, out var sm))
        {
            sm.CloseT = cl.TimeSeconds;
            _smokesByActor.Remove(cl.ActorNetGuid);
        }
        if (_wallsByActor.TryGetValue(cl.ActorNetGuid, out var w))
        {
            w.DestroyT = cl.TimeSeconds;
            _wallsByActor.Remove(cl.ActorNetGuid);
        }
    }

    private void OnFlashCast(ValorantFlashCast fc)
    {
        var (agent, curve) = MapFlashKind(fc.FlashKind.ToString());
        uint? casterPs = fc.CasterPlayerStateNetGuid;
        if (casterPs == null && fc.CasterCharacterNetGuid is uint cg && _charToPs.TryGetValue(cg, out uint ps))
            casterPs = ps;

        var fl = new FlashInstance
        {
            ActorId = fc.FlashActorNetGuid,
            Agent = agent,
            Curve = curve,
            CasterPs = casterPs,
            CastT = fc.TimeSeconds,
            ExplodeT = fc.TimeSeconds + 0.7f,
        };
        if (fc.Location is { } loc)
        {
            var cm = NormalizeCm(loc);
            fl.CastX = cm.x; fl.CastY = cm.y; fl.CastZ = cm.z;
            fl.HasCastPos = true;
        }
        _flashesByActor[fc.FlashActorNetGuid] = fl;
        _allFlashes.Add(fl);
    }

    private void OnFlashExploded(ValorantFlashExploded fe)
    {
        if (!_flashesByActor.TryGetValue(fe.FlashActorNetGuid, out var fl))
        {
            var (agent, curve) = MapFlashKind(fe.FlashKind.ToString());
            fl = new FlashInstance
            {
                ActorId = fe.FlashActorNetGuid,
                Agent = agent,
                Curve = curve,
                CastT = fe.TimeSeconds - 0.7f,
                ExplodeT = fe.TimeSeconds,
            };
            _flashesByActor[fe.FlashActorNetGuid] = fl;
            _allFlashes.Add(fl);
        }
        fl.ExplodeT = fe.TimeSeconds;
        if (fe.Location is { } loc)
        {
            var cm = NormalizeCm(loc);
            fl.ExplodeX = cm.x; fl.ExplodeY = cm.y; fl.ExplodeZ = cm.z;
            fl.HasExplodePos = true;
        }
    }

    private void OnFlashHit(ValorantFlashPlayerHit fh)
    {
        uint ps = fh.TargetPlayerStateNetGuid ?? (_charToPs.TryGetValue(fh.TargetCharacterNetGuid, out uint p) ? p : 0);
        if (ps == 0) return;
        float dur = fh.InitialDurationSeconds ?? 1.5f;
        if (dur <= 0.05f) return;
        if (!_psBlinds.TryGetValue(ps, out var list))
        {
            list = new List<BlindSample>(16);
            _psBlinds[ps] = list;
        }
        list.Add(new BlindSample(fh.TimeSeconds, dur, fh.FlashKind?.ToString() ?? "Flash"));
    }

    private void OnNearsightCast(ValorantNearsightCast nc)
    {
        string kind = nc.NearsightKind.ToString();
        if (!kind.Contains("Reyna", StringComparison.OrdinalIgnoreCase)) return;
        uint? casterPs = nc.CasterPlayerStateNetGuid;
        if (casterPs == null && nc.CasterCharacterNetGuid is uint cg && _charToPs.TryGetValue(cg, out uint ps))
            casterPs = ps;
        var fl = new FlashInstance
        {
            ActorId = nc.NearsightActorNetGuid,
            Agent = "reyna",
            Curve = "straight",
            CasterPs = casterPs,
            CastT = nc.TimeSeconds,
            ExplodeT = nc.TimeSeconds + 0.4f,
        };
        if (nc.Location is { } loc)
        {
            var cm = NormalizeCm(loc);
            fl.CastX = cm.x; fl.CastY = cm.y; fl.CastZ = cm.z;
            fl.HasCastPos = true;
        }
        _flashesByActor[nc.NearsightActorNetGuid] = fl;
        _allFlashes.Add(fl);
    }

    private void OnNearsightActivated(ValorantNearsightActivated na)
    {
        if (_flashesByActor.TryGetValue(na.NearsightActorNetGuid, out var fl))
        {
            fl.ExplodeT = na.TimeSeconds;
            if (na.Location is { } loc)
            {
                var cm = NormalizeCm(loc);
                fl.ExplodeX = cm.x; fl.ExplodeY = cm.y; fl.ExplodeZ = cm.z;
                fl.HasExplodePos = true;
            }
        }
    }

    private void OnNearsightHit(ValorantNearsightPlayerHit nh)
    {
        uint ps = nh.TargetPlayerStateNetGuid ?? (_charToPs.TryGetValue(nh.TargetCharacterNetGuid, out uint p) ? p : 0);
        if (ps == 0) return;
        float dur = nh.ConfiguredDurationSeconds ?? 1.6f;
        if (!_psBlinds.TryGetValue(ps, out var list))
        {
            list = new List<BlindSample>(16);
            _psBlinds[ps] = list;
        }
        list.Add(new BlindSample(nh.TimeSeconds, dur, nh.NearsightKind.ToString()));
    }

    private void OnWallPlaced(ValorantWallPlaced wp)
    {
        string kind = InferWallKind(wp.WallKind.ToString());
        if (wp.WallStart is { } ws && wp.WallEnd is { } we)
        {
            var sCm = NormalizeCm(ws);
            var eCm = NormalizeCm(we);
            var w = new WallInstance
            {
                ActorId = wp.WallActorNetGuid,
                Kind = kind,
                HasEndpoints = true,
                StartX = sCm.x, StartY = sCm.y, StartZ = sCm.z,
                EndX = eCm.x, EndY = eCm.y, EndZ = eCm.z,
                X = (sCm.x + eCm.x) * 0.5,
                Y = (sCm.y + eCm.y) * 0.5,
                Z = (sCm.z + eCm.z) * 0.5,
                SpawnT = wp.TimeSeconds,
            };
            _wallsByActor[wp.WallActorNetGuid] = w;
            _allWalls.Add(w);
        }
        else if (wp.Location is { } loc)
        {
            var cm = NormalizeCm(loc);
            var w = new WallInstance
            {
                ActorId = wp.WallActorNetGuid,
                Kind = kind,
                X = cm.x, Y = cm.y, Z = cm.z,
                YawDeg = wp.Rotation?.Yaw ?? 0.0,
                Width = kind == "sage" ? 10.0 : 8.0,
                SpawnT = wp.TimeSeconds,
            };
            _wallsByActor[wp.WallActorNetGuid] = w;
            _allWalls.Add(w);
        }
    }

    private void OnWallSegmentSpawned(ValorantWallSegmentSpawned ws)
    {
        if (ws.Location is not { } loc) return;
        var cm = NormalizeCm(loc);
        // Prefer individual Sage Barrier segments over the parent wall placeholder
        if (_wallsByActor.TryGetValue(ws.WallActorNetGuid, out var parent))
        {
            parent.DestroyT = Math.Min(parent.DestroyT, ws.TimeSeconds);
        }
        var seg = new WallInstance
        {
            ActorId = ws.SegmentActorNetGuid,
            Kind = "sage",
            X = cm.x, Y = cm.y, Z = cm.z,
            YawDeg = ws.Rotation?.Yaw ?? 0.0,
            Width = 2.6,
            Height = 3.2,
            Depth = 0.85,
            SpawnT = ws.TimeSeconds,
        };
        _wallsByActor[ws.SegmentActorNetGuid] = seg;
        _allWalls.Add(seg);
    }

    private void OnWallSegmentDestroyed(ValorantWallSegmentDestroyed wsd)
    {
        if (_wallsByActor.TryGetValue(wsd.SegmentActorNetGuid, out var seg))
        {
            seg.DestroyT = wsd.TimeSeconds;
            _wallsByActor.Remove(wsd.SegmentActorNetGuid);
        }
    }

    private void OnWallDestroyed(ValorantWallDestroyed wd)
    {
        if (_wallsByActor.TryGetValue(wd.WallActorNetGuid, out var w))
        {
            w.DestroyT = wd.TimeSeconds;
            _wallsByActor.Remove(wd.WallActorNetGuid);
        }
    }

    private void OnRpc(RpcReceived rpc)
    {
        if (rpc.Payload is MulticastNotifyDamageBaseParameters dmg)
        {
            uint victimPs = 0;
            if (dmg.Character.NetGuid != 0 && _charToPs.TryGetValue(dmg.Character.NetGuid, out uint vps1)) victimPs = vps1;
            else if (_charToPs.TryGetValue(rpc.ActorNetGuid, out uint vps2)) victimPs = vps2;

            uint killerPs = dmg.DamagerPlayerState.NetGuid != 0
                ? dmg.DamagerPlayerState.NetGuid
                : (dmg.KillCreditPlayerState.NetGuid != 0 ? dmg.KillCreditPlayerState.NetGuid : 0);

            if (victimPs != 0 && dmg.DamageTaken > 0f && dmg.DamageTaken < 1000f)
            {
                string region = dmg.RegionalDamage.ToString();
                _damages.Add(new DamageSample(rpc.TimeSeconds, victimPs, killerPs, dmg.DamageTaken, region, dmg.DamageKilledTarget));
                _psDamageTakenInRound[victimPs] = _psDamageTakenInRound.GetValueOrDefault(victimPs) + dmg.DamageTaken;
            }
        }
        else if (rpc.Payload is MulticastNotifyKilledEnemyParameters kill)
        {
            uint killerChar = kill.KillerCharacter.NetGuid;
            uint victimChar = kill.KilledCharacter.NetGuid;
            if (!_charToPs.TryGetValue(killerChar, out uint killerPs)) return;
            if (!_charToPs.TryGetValue(victimChar, out uint victimPs)) return;
            if (killerPs == victimPs) return;

            string killerWeapon = FindLastWeapon(killerPs, rpc.TimeSeconds, _currentRound);
            string victimWeapon = FindLastWeapon(victimPs, rpc.TimeSeconds, _currentRound);
            int killerHp = EstimateHp(killerPs);
            int victimHpBefore = EstimateHpBeforeLethal(victimPs, rpc.TimeSeconds);
            var alive = new HashSet<uint>(_psToSubject.Keys.Where(ps => !_deadInRound.Contains(ps) && ps != killerPs && ps != victimPs));

            _kills.Add(new RawKill
            {
                TimeSec = rpc.TimeSeconds,
                Round = Math.Max(1, _currentRound),
                RoundLiveSec = _roundLiveSec,
                KillerChar = killerChar,
                VictimChar = victimChar,
                KillerPs = killerPs,
                VictimPs = victimPs,
                Multikill = kill.MultikillLevel,
                KillerWeapon = killerWeapon,
                VictimWeapon = victimWeapon,
                KillerHp = killerHp,
                VictimHpBefore = victimHpBefore,
                SpikePlanted = _spikePlanted,
                SpikePosCm = _spikePlanted ? _spikePosCm : null,
                AlivePsSnapshot = alive,
            });

            _deadInRound.Add(victimPs);
        }
    }

    private int EstimateHp(uint psGuid)
    {
        int startHp = 100 + (_psArmorInRound.TryGetValue(psGuid, out int arm) ? arm : (_currentRound == 1 || _currentRound == 13 ? 25 : 50));
        int dmg = (int)Math.Round(_psDamageTakenInRound.GetValueOrDefault(psGuid));
        return Math.Clamp(startHp - dmg, 1, 150);
    }

    private int EstimateHpBeforeLethal(uint psGuid, float killT)
    {
        int startHp = 100 + (_psArmorInRound.TryGetValue(psGuid, out int arm) ? arm : (_currentRound == 1 || _currentRound == 13 ? 25 : 50));
        float dmgBefore = 0f;
        for (int i = _damages.Count - 1; i >= 0; i--)
        {
            var d = _damages[i];
            if (d.T < _roundLiveSec) break;
            if (d.VictimPs != psGuid) continue;
            if (killT - d.T > 0.35f) dmgBefore += d.Damage;
        }
        return Math.Clamp(startHp - (int)Math.Round(dmgBefore), 1, 150);
    }

    private string FindLastWeapon(uint psGuid, float t, int round)
    {
        if (_psShots.TryGetValue(psGuid, out var shots) && shots.Count > 0)
        {
            int lo = 0, hi = shots.Count - 1, best = -1;
            while (lo <= hi)
            {
                int mid = (lo + hi) / 2;
                if (shots[mid].T <= t + 0.2f) { best = mid; lo = mid + 1; }
                else hi = mid - 1;
            }
            if (best >= 0 && t - shots[best].T <= 120f)
                return shots[best].Weapon;
        }
        return (round == 1 || round == 13) ? "Classic" : "Vandal";
    }

    private int CountRecentShots(uint psGuid, float t, float windowSec)
    {
        if (!_psShots.TryGetValue(psGuid, out var shots) || shots.Count == 0) return 0;
        int count = 0;
        for (int i = shots.Count - 1; i >= 0; i--)
        {
            if (shots[i].T > t + 0.1f) continue;
            if (t - shots[i].T > windowSec) break;
            count++;
        }
        return count;
    }

    private float? FindActiveBlind(uint psGuid, float t)
    {
        if (!_psBlinds.TryGetValue(psGuid, out var list) || list.Count == 0) return null;
        for (int i = list.Count - 1; i >= 0; i--)
        {
            var b = list[i];
            if (b.T > t + 0.1f) continue;
            float remaining = (b.T + b.DurationSec) - t;
            if (remaining > 0.05f && t - b.T <= 4.0f) return (float)Round2(b.DurationSec);
            if (t - b.T > 5.0f) break;
        }
        return null;
    }

    private (bool headshot, int damageDealt) FindKillDamageStats(uint killerPs, uint victimPs, float killT)
    {
        bool hs = false;
        float total = 0f;
        for (int i = _damages.Count - 1; i >= 0; i--)
        {
            var d = _damages[i];
            if (d.T > killT + 0.25f) continue;
            if (killT - d.T > 3.5f) break;
            if (d.VictimPs != victimPs) continue;
            if (d.KillerPs != 0 && d.KillerPs != killerPs) continue;
            total += d.Damage;
            if (d.Region.Contains("Head", StringComparison.OrdinalIgnoreCase)) hs = true;
        }
        return (hs, (int)Math.Round(total));
    }

    private static (double x, double y, double z) NormalizeCm(FVector v)
    {
        if (v.ScaleFactor == 100 && Math.Max(Math.Abs(v.X), Math.Abs(v.Y)) < 250.0)
            return (v.X * 100.0, v.Y * 100.0, v.Z * 100.0);
        return (v.X, v.Y, v.Z);
    }

    private static string InferSmokeAgent(string path)
    {
        string p = path.ToLowerInvariant();
        if (p.Contains("smonk") || p.Contains("clove")) return "clove";
        if (p.Contains("wushu") || p.Contains("jett") || p.Contains("cloudburst")) return "jett";
        if (p.Contains("sarge") || p.Contains("brim")) return "brimstone";
        if (p.Contains("rift") || p.Contains("astra") || p.Contains("nebula")) return "astra";
        if (p.Contains("pandemic") || p.Contains("viper")) return "viper";
        return "omen";
    }

    private static string InferWallKind(string kind)
    {
        string k = kind.ToLowerInvariant();
        if (k.Contains("sage") || k.Contains("barrier")) return "sage";
        if (k.Contains("viper")) return "viper";
        if (k.Contains("harbor")) return "harbor";
        if (k.Contains("phoenix")) return "phoenix";
        if (k.Contains("neon")) return "neon";
        if (k.Contains("deadlock")) return "deadlock";
        if (k.Contains("iso")) return "iso";
        return "sage";
    }

    private static (string agent, string curve) MapFlashKind(string kind)
    {
        string k = kind.ToLowerInvariant();
        if (k.Contains("phoenix")) return ("phoenix", k.Contains("left") ? "left" : "right");
        if (k.Contains("yoru") || k.Contains("blindside")) return ("yoru", "right");
        if (k.Contains("breach")) return ("breach", "straight");
        if (k.Contains("skye")) return ("skye", "straight");
        if (k.Contains("kayo") || k.Contains("grenadier")) return ("kayo", "straight");
        if (k.Contains("reyna")) return ("reyna", "straight");
        return ("phoenix", "right");
    }

    private static Dictionary<string, string> ExtractAgentsFromHeader(ValorantReplayReadResult result)
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var gsd = result.Metadata.ReplayHeader.GameSpecificData;
        if (gsd == null) return map;
        foreach (string item in gsd)
        {
            if (string.IsNullOrWhiteSpace(item) || !item.Contains("playerLoadouts", StringComparison.Ordinal)) continue;
            try
            {
                using var doc = JsonDocument.Parse(item);
                if (!doc.RootElement.TryGetProperty("playerLoadouts", out var arr) || arr.ValueKind != JsonValueKind.Array) continue;
                foreach (var entry in arr.EnumerateArray())
                {
                    string? subj = entry.TryGetProperty("subject", out var sEl) ? sEl.GetString() : null;
                    string? charId = entry.TryGetProperty("characterId", out var cEl) ? cEl.GetString() : null;
                    if (!string.IsNullOrEmpty(subj) && !string.IsNullOrEmpty(charId))
                    {
                        map[subj] = AgentUuidMap.TryGetValue(charId, out var name) ? name : "Phoenix";
                    }
                }
            }
            catch { }
        }
        return map;
    }

    private Dictionary<uint, string> AssignTeams()
    {
        var teams = new Dictionary<uint, string>();
        var psList = _psToSubject.Keys.ToList();
        if (psList.Count == 0) return teams;

        var adj = psList.ToDictionary(p => p, _ => new HashSet<uint>());
        foreach (var k in _kills)
        {
            if (adj.ContainsKey(k.KillerPs) && adj.ContainsKey(k.VictimPs))
            {
                adj[k.KillerPs].Add(k.VictimPs);
                adj[k.VictimPs].Add(k.KillerPs);
            }
        }

        var color = new Dictionary<uint, int>();
        var ordered = psList.OrderByDescending(p => _round1Spawn.TryGetValue(p, out var sp) ? sp.y : 0).ToList();
        foreach (uint start in ordered)
        {
            if (color.ContainsKey(start)) continue;
            int startCol = 0;
            if (color.Count > 0 && _round1Spawn.TryGetValue(start, out var spStart))
            {
                double d0 = double.PositiveInfinity, d1 = double.PositiveInfinity;
                foreach (var kv in color)
                {
                    if (!_round1Spawn.TryGetValue(kv.Key, out var spOther)) continue;
                    double d = MathExt.hypot(spStart.x - spOther.x, spStart.y - spOther.y);
                    if (kv.Value == 0 && d < d0) d0 = d;
                    if (kv.Value == 1 && d < d1) d1 = d;
                }
                startCol = d0 <= d1 ? 0 : 1;
            }
            var q = new Queue<uint>();
            color[start] = startCol;
            q.Enqueue(start);
            while (q.Count > 0)
            {
                uint u = q.Dequeue();
                foreach (uint v in adj[u])
                {
                    if (!color.ContainsKey(v))
                    {
                        color[v] = 1 - color[u];
                        q.Enqueue(v);
                    }
                }
            }
        }

        foreach (var kv in color)
            teams[kv.Key] = kv.Value == 0 ? "Red" : "Blue";
        return teams;
    }

    private MoveSample? SampleAt(uint psGuid, float t)
    {
        if (!_psMoves.TryGetValue(psGuid, out var list) || list.Count == 0) return null;
        int lo = 0, hi = list.Count - 1, best = -1;
        while (lo <= hi)
        {
            int mid = (lo + hi) / 2;
            if (list[mid].T <= t) { best = mid; lo = mid + 1; }
            else hi = mid - 1;
        }
        if (best < 0) return null;
        var a = list[best];
        if (t - a.T > 12f) return null;
        if (best + 1 < list.Count)
        {
            var b = list[best + 1];
            float dt = b.T - a.T;
            if (dt > 0.0001f && dt < 0.5f)
            {
                double dist = Math.Sqrt((b.X - a.X) * (b.X - a.X) + (b.Y - a.Y) * (b.Y - a.Y));
                if (dist < 400.0)
                {
                    double w = (t - a.T) / dt;
                    double yaw = LerpAngleDeg(a.Yaw, b.Yaw, w);
                    return new MoveSample(t, a.X + (b.X - a.X) * w, a.Y + (b.Y - a.Y) * w, a.Z + (b.Z - a.Z) * w, yaw, a.Crouch);
                }
            }
        }
        return a;
    }

    private List<double[]>? BuildPreFightTrack(uint psGuid, float killT, float roundLiveT, float windowSec = 3.5f, int hz = 30)
    {
        if (!_psMoves.TryGetValue(psGuid, out var list) || list.Count < 4) return null;
        float startT = Math.Max(roundLiveT, killT - windowSec);
        if (killT - startT < 0.35f) return null;

        var raw = new List<MoveSample>();
        int lo = 0, hi = list.Count - 1, firstIdx = list.Count;
        while (lo <= hi)
        {
            int mid = (lo + hi) / 2;
            if (list[mid].T >= startT - 0.1f) { firstIdx = mid; hi = mid - 1; }
            else lo = mid + 1;
        }
        for (int i = firstIdx; i < list.Count && list[i].T <= killT + 0.05f; i++)
            raw.Add(list[i]);

        if (raw.Count < 3) return null;

        int validStart = 0;
        for (int i = 1; i < raw.Count; i++)
        {
            double d = Math.Sqrt((raw[i].X - raw[i - 1].X) * (raw[i].X - raw[i - 1].X) +
                                 (raw[i].Y - raw[i - 1].Y) * (raw[i].Y - raw[i - 1].Y));
            if (d > 450.0) validStart = i;
        }
        if (validStart > 0) raw = raw.GetRange(validStart, raw.Count - validStart);
        if (raw.Count < 3) return null;

        float t0 = Math.Max(startT, raw[0].T);
        float t1 = Math.Min(killT, raw[^1].T);
        if (t1 - t0 < 0.3f) return null;

        var shotTimes = new List<float>();
        if (_psShots.TryGetValue(psGuid, out var shots))
        {
            foreach (var s in shots)
                if (s.T >= t0 - 0.05f && s.T <= t1 + 0.05f) shotTimes.Add(s.T);
        }

        double minZ = raw.Min(m => m.Z);

        int steps = Math.Clamp((int)Math.Round((t1 - t0) * hz), 8, 120);
        var outTrack = new List<double[]>(steps + 1);
        int cursor = 0;

        for (int i = 0; i <= steps; i++)
        {
            float t = t0 + (t1 - t0) * (i / (float)steps);
            while (cursor + 1 < raw.Count && raw[cursor + 1].T < t) cursor++;
            var a = raw[cursor];
            var b = cursor + 1 < raw.Count ? raw[cursor + 1] : a;
            float dt = b.T - a.T;
            double w = dt > 0.0001f ? Math.Clamp((t - a.T) / dt, 0.0, 1.0) : 0.0;

            double rx = a.X + (b.X - a.X) * w;
            double ry = a.Y + (b.Y - a.Y) * w;
            double rz = a.Z + (b.Z - a.Z) * w;
            double yaw = LerpAngleDeg(a.Yaw, b.Yaw, w);
            double vz = dt > 0.005f ? Math.Abs((b.Z - a.Z) / dt) : 0.0;
            int crouch = a.Crouch ? 1 : 0;
            int fired = shotTimes.Any(st => Math.Abs(st - t) <= 0.08f) ? 1 : 0;
            int air = (vz > 140.0 || (rz - minZ > 45.0 && vz > 40.0)) ? 1 : 0;

            var p = ToOpenAimPos(rx, ry, rz, -1.0);
            outTrack.Add(new[]
            {
                Round3(t - t0),
                p.X,
                p.Y,
                p.Z,
                ToOpenAimYawDeg(yaw),
                crouch,
                fired,
                air,
            });
        }

        return outTrack;
    }

    public VrfMatchOutput BuildMatch(ValorantReplayReadResult result, long parseMs)
    {
        var agentsBySubject = ExtractAgentsFromHeader(result);
        var teams = AssignTeams();

        string mapRaw = result.Metadata.ReplayHeader.LevelNamesAndTimes?.FirstOrDefault().LevelName ?? "";
        string mapCode = mapRaw.Split('/', StringSplitOptions.RemoveEmptyEntries).LastOrDefault() ?? "Unknown";

        var killsCount = new Dictionary<uint, int>();
        var deathsCount = new Dictionary<uint, int>();
        foreach (var k in _kills)
        {
            killsCount[k.KillerPs] = killsCount.GetValueOrDefault(k.KillerPs) + 1;
            deathsCount[k.VictimPs] = deathsCount.GetValueOrDefault(k.VictimPs) + 1;
        }

        int redScore = 0, blueScore = 0;
        foreach (var surv in _roundEndSurvivors)
        {
            int redAlive = surv.Count(ps => teams.GetValueOrDefault(ps) == "Red");
            int blueAlive = surv.Count(ps => teams.GetValueOrDefault(ps) == "Blue");
            if (redAlive > 0 && blueAlive == 0) redScore++;
            else if (blueAlive > 0 && redAlive == 0) blueScore++;
            else if (redAlive > blueAlive) redScore++;
            else if (blueAlive > redAlive) blueScore++;
        }

        var players = new List<VrfPlayerOut>();
        var agentTeamCounts = new Dictionary<string, int>();
        foreach (var kv in _psToSubject.OrderBy(x => teams.GetValueOrDefault(x.Key, "Red")).ThenBy(x => _psToPlayerId.GetValueOrDefault(x.Key)))
        {
            uint ps = kv.Key;
            string subj = kv.Value;
            string team = teams.GetValueOrDefault(ps, "Red");
            string agent = agentsBySubject.GetValueOrDefault(subj, "Phoenix");
            string key = $"{team}:{agent}";
            agentTeamCounts[key] = agentTeamCounts.GetValueOrDefault(key) + 1;
            string name = agentTeamCounts[key] > 1 ? $"{agent} #{agentTeamCounts[key]}" : agent;

            players.Add(new VrfPlayerOut
            {
                Puuid = subj,
                Name = name,
                Tag = team,
                Team = team,
                Agent = agent,
                Kills = killsCount.GetValueOrDefault(ps),
                Deaths = deathsCount.GetValueOrDefault(ps),
                Assists = 0,
            });
        }

        var duels = new List<VrfDuelOut>();
        int idx = 0;
        foreach (var k in _kills)
        {
            if (!_psToSubject.TryGetValue(k.KillerPs, out string? killerSubj)) continue;
            if (!_psToSubject.TryGetValue(k.VictimPs, out string? victimSubj)) continue;

            var kSample = SampleAt(k.KillerPs, k.TimeSec);
            var vSample = SampleAt(k.VictimPs, k.TimeSec);
            if (kSample == null || vSample == null) continue;

            var kPos = ToOpenAimPos(kSample.Value.X, kSample.Value.Y, kSample.Value.Z, -1.0);
            var vPos = ToOpenAimPos(vSample.Value.X, vSample.Value.Y, vSample.Value.Z, -1.0);
            double midX = (kPos.X + vPos.X) * 0.5;
            double midZ = (kPos.Z + vPos.Z) * 0.5;

            var aliveOthers = new List<VrfOtherOut>();
            foreach (uint otherPs in k.AlivePsSnapshot)
            {
                if (!_psToSubject.TryGetValue(otherPs, out string? otherSubj)) continue;
                var oSample = SampleAt(otherPs, k.TimeSec);
                if (oSample == null) continue;
                var oPos = ToOpenAimPos(oSample.Value.X, oSample.Value.Y, oSample.Value.Z, -1.0);
                string oTeam = teams.GetValueOrDefault(otherPs, "Red");
                string oAgent = agentsBySubject.GetValueOrDefault(otherSubj, "Phoenix");
                double distToFight = MathExt.hypot(oPos.X - midX, oPos.Z - midZ);
                aliveOthers.Add(new VrfOtherOut
                {
                    Puuid = otherSubj,
                    Name = oAgent,
                    Team = oTeam,
                    Agent = oAgent,
                    WeaponName = FindLastWeapon(otherPs, k.TimeSec, k.Round),
                    Hp = EstimateHp(otherPs),
                    Pos = oPos,
                    YawDeg = ToOpenAimYawDeg(oSample.Value.Yaw),
                    // Include compact 15Hz pre-fight track for nearby players (within 28m)
                    Track = distToFight <= 28.0 ? BuildPreFightTrack(otherPs, k.TimeSec, k.RoundLiveSec, 3.0f, 15) : null,
                });
            }

            // Active smokes at kill time (within 65m of fight)
            var activeSmokes = new List<VrfSmokeOut>();
            foreach (var sm in _allSmokes)
            {
                if (sm.SpawnT > k.TimeSec) continue;
                float age = k.TimeSec - sm.SpawnT;
                if (age > 20f || k.TimeSec > sm.CloseT) continue;
                var sPos = ToOpenAimPos(sm.X, sm.Y, sm.Z, 0.0);
                if (MathExt.hypot(sPos.X - midX, sPos.Z - midZ) > 65.0) continue;
                activeSmokes.Add(new VrfSmokeOut
                {
                    Agent = sm.Agent,
                    Pos = sPos,
                    AgeSec = Round2(age),
                });
            }

            // Recent flashes within 4.5s before kill and 45m of fight
            var recentFlashes = new List<VrfFlashOut>();
            foreach (var fl in _allFlashes)
            {
                float dt = k.TimeSec - fl.ExplodeT;
                if (dt < -0.5f || dt > 4.5f) continue;
                var fPos = fl.HasExplodePos
                    ? ToOpenAimPos(fl.ExplodeX, fl.ExplodeY, fl.ExplodeZ, 0.0)
                    : (fl.HasCastPos ? ToOpenAimPos(fl.CastX, fl.CastY, fl.CastZ, 0.0) : null);
                if (fPos == null) continue;
                if (MathExt.hypot(fPos.X - midX, fPos.Z - midZ) > 45.0) continue;
                string? casterSubj = fl.CasterPs is uint cps && _psToSubject.TryGetValue(cps, out var cs) ? cs : null;
                recentFlashes.Add(new VrfFlashOut
                {
                    Agent = fl.Agent,
                    Curve = fl.Curve,
                    CasterPuuid = casterSubj,
                    Pos = fPos,
                    SecondsBeforeKill = Round2(Math.Max(0, dt)),
                });
            }

            // Active walls at kill time (within 60m of fight)
            var activeWalls = new List<VrfWallOut>();
            foreach (var w in _allWalls)
            {
                if (w.SpawnT > k.TimeSec) continue;
                float age = k.TimeSec - w.SpawnT;
                if (age > 45f || k.TimeSec > w.DestroyT) continue;
                var wPos = ToOpenAimPos(w.X, w.Y, w.Z, 0.0);
                if (MathExt.hypot(wPos.X - midX, wPos.Z - midZ) > 60.0) continue;
                VrfPos? startP = w.HasEndpoints ? ToOpenAimPos(w.StartX, w.StartY, w.StartZ, 0.0) : null;
                VrfPos? endP = w.HasEndpoints ? ToOpenAimPos(w.EndX, w.EndY, w.EndZ, 0.0) : null;
                double width = w.Width;
                double turnDeg = ToOpenAimYawDeg(w.YawDeg);
                if (startP != null && endP != null)
                {
                    width = Math.Max(1.0, Round2(MathExt.hypot(endP.X - startP.X, endP.Z - startP.Z)));
                    turnDeg = Round2(Math.Atan2(-(endP.Z - startP.Z), endP.X - startP.X) * 180.0 / Math.PI);
                }
                activeWalls.Add(new VrfWallOut
                {
                    Kind = w.Kind,
                    Pos = wPos,
                    Start = startP,
                    End = endP,
                    Width = Round2(width),
                    Height = w.Height,
                    Depth = w.Depth,
                    TurnDeg = turnDeg,
                });
            }

            var (headshot, dmgDealt) = FindKillDamageStats(k.KillerPs, k.VictimPs, k.TimeSec);
            var killerTrack = BuildPreFightTrack(k.KillerPs, k.TimeSec, k.RoundLiveSec, 3.5f, 30);
            var victimTrack = BuildPreFightTrack(k.VictimPs, k.TimeSec, k.RoundLiveSec, 3.5f, 30);

            idx++;
            duels.Add(new VrfDuelOut
            {
                Id = $"d-{idx}",
                Round = k.Round,
                TimeMs = Math.Max(0, (int)Math.Round((k.TimeSec - k.RoundLiveSec) * 1000f)),
                KillerPuuid = killerSubj,
                VictimPuuid = victimSubj,
                WeaponName = k.KillerWeapon,
                KillerWeapon = k.KillerWeapon,
                VictimWeapon = k.VictimWeapon,
                KillerHp = k.KillerHp,
                VictimHp = k.VictimHpBefore,
                Headshot = headshot ? true : null,
                DamageDealt = dmgDealt > 0 ? dmgDealt : null,
                Multikill = k.Multikill > 1 ? k.Multikill : null,
                KillerShots3s = CountRecentShots(k.KillerPs, k.TimeSec, 3.0f),
                VictimShots3s = CountRecentShots(k.VictimPs, k.TimeSec, 3.0f),
                KillerBlindedSec = FindActiveBlind(k.KillerPs, k.TimeSec),
                VictimBlindedSec = FindActiveBlind(k.VictimPs, k.TimeSec),
                SpikePlanted = k.SpikePlanted ? true : null,
                SpikePos = k.SpikePosCm is { } spc ? ToOpenAimPos(spc.x, spc.y, spc.z, 0.0) : null,
                KillerPos = kPos,
                VictimPos = vPos,
                KillerYawDeg = ToOpenAimYawDeg(kSample.Value.Yaw),
                VictimYawDeg = ToOpenAimYawDeg(vSample.Value.Yaw),
                AliveOthers = aliveOthers,
                KillerTrack = killerTrack,
                VictimTrack = victimTrack,
                Smokes = activeSmokes.Count > 0 ? activeSmokes : null,
                Flashes = recentFlashes.Count > 0 ? recentFlashes : null,
                Walls = activeWalls.Count > 0 ? activeWalls : null,
            });
        }

        return new VrfMatchOutput
        {
            Format = "openaim-vrf-v1",
            MatchId = !string.IsNullOrEmpty(_matchId) ? _matchId : result.Metadata.ReplayInfo.FriendlyName,
            MapRaw = mapRaw,
            MapName = mapCode,
            DurationMs = result.Metadata.ReplayInfo.LengthInMs,
            ParseMs = parseMs,
            Score = new Dictionary<string, int> { ["Red"] = redScore, ["Blue"] = blueScore },
            Players = players,
            Duels = duels,
        };
    }

    private static VrfPos ToOpenAimPos(double rx, double ry, double rz, double zOffsetMeters)
    {
        return new VrfPos
        {
            X = Round2(ry / 100.0),
            Y = Round2(rz / 100.0 + zOffsetMeters),
            Z = Round2(-rx / 100.0),
        };
    }

    private static double ToOpenAimYawDeg(double unrealYawDeg)
    {
        double deg = -unrealYawDeg;
        while (deg > 180.0) deg -= 360.0;
        while (deg < -180.0) deg += 360.0;
        double r = Math.Round(deg * 10.0) / 10.0;
        return r == 0 ? 0 : r;
    }

    private static double LerpAngleDeg(double a, double b, double w)
    {
        double diff = ((b - a + 540.0) % 360.0) - 180.0;
        return a + diff * w;
    }

    private static double Round2(double v) => Math.Round(v * 100.0) / 100.0;
    private static double Round3(double v) => Math.Round(v * 1000.0) / 1000.0;
}

static class MathExt
{
    public static double hypot(double a, double b) => Math.Sqrt(a * a + b * b);
}

sealed class VrfMatchOutput
{
    public string Format { get; set; } = "openaim-vrf-v1";
    public string MatchId { get; set; } = "";
    public string MapRaw { get; set; } = "";
    public string MapName { get; set; } = "";
    public long DurationMs { get; set; }
    public long ParseMs { get; set; }
    public Dictionary<string, int> Score { get; set; } = new();
    public List<VrfPlayerOut> Players { get; set; } = new();
    public List<VrfDuelOut> Duels { get; set; } = new();
}

sealed class VrfPlayerOut
{
    public string Puuid { get; set; } = "";
    public string Name { get; set; } = "";
    public string Tag { get; set; } = "";
    public string Team { get; set; } = "Red";
    public string Agent { get; set; } = "Phoenix";
    public int Kills { get; set; }
    public int Deaths { get; set; }
    public int Assists { get; set; }
}

sealed class VrfPos
{
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
}

sealed class VrfOtherOut
{
    public string Puuid { get; set; } = "";
    public string Name { get; set; } = "";
    public string Team { get; set; } = "";
    public string Agent { get; set; } = "";
    public string? WeaponName { get; set; }
    public int? Hp { get; set; }
    public VrfPos Pos { get; set; } = new();
    public double YawDeg { get; set; }
    public List<double[]>? Track { get; set; }
}

sealed class VrfSmokeOut
{
    public string Agent { get; set; } = "omen";
    public VrfPos Pos { get; set; } = new();
    public double AgeSec { get; set; }
}

sealed class VrfFlashOut
{
    public string Agent { get; set; } = "phoenix";
    public string Curve { get; set; } = "right";
    public string? CasterPuuid { get; set; }
    public VrfPos Pos { get; set; } = new();
    public double SecondsBeforeKill { get; set; }
}

sealed class VrfWallOut
{
    public string Kind { get; set; } = "sage";
    public VrfPos Pos { get; set; } = new();
    public VrfPos? Start { get; set; }
    public VrfPos? End { get; set; }
    public double Width { get; set; } = 2.6;
    public double Height { get; set; } = 3.2;
    public double Depth { get; set; } = 0.85;
    public double TurnDeg { get; set; }
}

sealed class VrfDuelOut
{
    public string Id { get; set; } = "";
    public int Round { get; set; }
    public int TimeMs { get; set; }
    public string KillerPuuid { get; set; } = "";
    public string VictimPuuid { get; set; } = "";
    public string WeaponName { get; set; } = "Vandal";
    public string? KillerWeapon { get; set; }
    public string? VictimWeapon { get; set; }
    public int? KillerHp { get; set; }
    public int? VictimHp { get; set; }
    public bool? Headshot { get; set; }
    public int? DamageDealt { get; set; }
    public int? Multikill { get; set; }
    public int? KillerShots3s { get; set; }
    public int? VictimShots3s { get; set; }
    public float? KillerBlindedSec { get; set; }
    public float? VictimBlindedSec { get; set; }
    public bool? SpikePlanted { get; set; }
    public VrfPos? SpikePos { get; set; }
    public VrfPos KillerPos { get; set; } = new();
    public VrfPos VictimPos { get; set; } = new();
    public double KillerYawDeg { get; set; }
    public double VictimYawDeg { get; set; }
    public List<VrfOtherOut> AliveOthers { get; set; } = new();
    public List<double[]>? KillerTrack { get; set; }
    public List<double[]>? VictimTrack { get; set; }
    public List<VrfSmokeOut>? Smokes { get; set; }
    public List<VrfFlashOut>? Flashes { get; set; }
    public List<VrfWallOut>? Walls { get; set; }
}
