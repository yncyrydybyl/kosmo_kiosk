# Kosmo Kiosk (DE: Kosmo-Kiosk)

Status: design, v0.1. This file is the contract for the build. When the code and this file disagree, fix one of them in the same commit.

- Game id / cabinet namespace: `kosmo_kiosk` (unique; taken are `sorting_socks`, `antastic`, `guest`, `player`, `bunkerfunk`)
- Event namespace: `io.kosmo_kiosk.*`
- Workspace scope: `@kosmo/sim`, `@kosmo/widget`
- Languages: English and German ("du")
- Players: 1 to 8 per room (families, friend groups, kids 10+, adults with no tech knowledge)
- Talks to nothing but the Matrix widget API. All art and all sound are generated in code (PixiJS v8 + canvas, WebAudio). Fonts are bundled.
- Pace: an ongoing game. Short visits (2 to 5 minutes) over days. One season lasts 21 days.

---

## 1. Why this concept won (judging)

Two concepts were scored 1-10 on fun for the target players, originality, multiplayer without a server, platform fit (`marcade-cabinet/docs/game-playbook.md`) and buildability.

| | Fun | Originality | Serverless MP | Platform fit | Buildability | Sum |
|---|---|---|---|---|---|---|
| **Kosmo Kiosk** | 8 | 8 | 8 | 8 | 6 | **38** |
| Crumbstar Co-op | 7 | 6 | 8 | 6 | 6 | 33 |

- **Kosmo Kiosk wins.** It turns the genre's central idea inside out: the "hostile wave" is a crowd of customers, and defence means having full shelves and enough delivery scooters. A family can play that with no fighting at all. A Rush alarm aimed at one friend's kiosk gives the room a clear, warm reason to help ("send scooters to Mia!"). It has a fixed season deadline (day 21) and a named finale, the Grand Glutton.
- **Crumbstar Co-op** is solid and its determinism and balance notes are the best of the two. But it sits closer to a plain re-skin of the genre: fleets, a defence ring and a mold wave are the usual build-and-defend pattern with new names. Its chat summaries need `m.room.message`, which the cabinet does not allow (playbook Part C §0-1). Its five dense tabs risk feeling like a spreadsheet.
- **Neither is a known game renamed.** Both borrow only the abstract genre (a home base that grows over days, timed queues, research, vehicles on the move). Kosmo Kiosk has no attacks, no raids, no player-vs-player, no coordinates in the genre's style, and no copied resources, buildings, units, numbers or formulas.
- Buildability is the weak point of both. The scope cut in §11 and the balance lab in §10.3 are mandatory.

**Grafted from Crumbstar Co-op:**

1. **Big Orders** (from its convoys): one player opens a big order to a far moon with a departure window. Others add vehicles before it leaves. The reward grows with the number of joiners and is shared in proportion to the vehicles. This is the main source of Star Jam and a co-op verb that does not depend on a rush.
2. **"What's ready" list**: the first thing under the planet scene is one short list of what you can tap now (finished builds, landed gifts, an open Rush alarm, a Big Order about to leave), so a kid always knows what to do next.
3. **Integer fixed-point sim and the time-warp balance lab** with targets pinned as unit tests (§10.3): first Vending Machine stage on day 2 to 3, finish between day 15 and 20 with an active room, solo can finish by day 21.
4. **Digest verification**: where the full history is there, clients re-fold and compare the checkpoint hash; a mismatch is flagged in the debug overlay (co-op game, so a flag and not a ban).
5. **Look ideas**: wobbly moons with faces, vehicles shaped like snacks (a donut-shaped Snack Truck, a spoon-shaped Zip Scooter), crunchy and fizzy sound palette.
6. **Dropped from Kosmo**: plain-chat news cards. Kosmo Kiosk never sends `m.room.message`. Room news is a custom event that only the widget shows, and the cabinet's `notifications` rules give the nudges (§6.3).

---

## 2. Pitch

Everyone in the room runs a tiny all-night corner shop on their own pocket planet at the edge of a galaxy full of hungry **Nomlings**: round, fluffy aliens with wobbly antennae and very big appetites.

Every few hours a swarm of Nomlings drifts towards one kiosk. If the shelves are full and enough scooters are ready, the crowd gets served, cheers, and some of them become **regulars** who make your kiosk busier and better. If not, they politely nibble your stock bare, leave crumbs and float away. Nobody ever fights anybody. Defence is supply.

The whole room is one ragtag shopkeepers' co-op, **The Late Shift** (DE: **Die Spätschicht**). Together you build **the Galaxy's Biggest Vending Machine** before the **Grand Glutton**, a moon-sized Nomling, arrives on day 21. If the machine is ready in time, the Glutton gets the snack of its life, becomes the co-op's mascot and the next season begins.

You play a few minutes now and then: tap finished builds, queue the next one, answer a Rush alarm by sending scooters to a friend's kiosk, add a Freezer Barge to a Big Order, or gift a crate of Fizz to someone whose shelves are empty.

---

## 3. Rules

### 3.1 Resources

All amounts are integers in **milli-units** inside the sim (1 shown unit = 1000). The UI shows whole units.

| id | EN | DE | Source | Use |
|---|---|---|---|---|
| `fizz` | Fizz | Sprudel | Fizz Well | builds, snacks (1 per Nomling) |
| `crumbs` | Crumbs | Krümel | Crumb Quarry | builds, snacks (2 per Nomling) |
| `jam` | Star Jam | Sternmarmelade | Star Jam Press (slow), Big Orders (fast), served swarms | upper levels, recipes, the Vending Machine |
| `hum` | Hum (power) | Summ (Strom) | Hamster Wheel | not stored; caps the mines |

Power: every mine level needs Hum. The kiosk itself gives 12 Hum, so a first Fizz Well runs before any Hamster Wheel. If the supply gives less Hum than the mines want, every mine runs at `supply * 1000 / demand` per mille (integer division). The UI shows a sleepy hamster when power is short.

Storage: Fizz and Crumbs are capped by Shelves, Star Jam by a fixed cap per Shelves level. Production stops at the cap (no overflow loss is shown as "Shelves full!").

### 3.2 Buildings (7)

| id | EN | DE | Does |
|---|---|---|---|
| `well` | Fizz Well | Sprudelquelle | Fizz per minute |
| `quarry` | Crumb Quarry | Krümelgrube | Crumbs per minute |
| `press` | Star Jam Press | Marmeladenpresse | a little Star Jam per minute (unlocked at kiosk level 4) |
| `wheel` | Hamster Wheel | Hamsterrad | Hum |
| `shelves` | Shelves | Regale | storage cap; also the stock that Nomlings nibble from |
| `garage` | Scooter Garage | Rollergarage | builds vehicles; higher levels build faster and unlock vehicle types |
| `kitchen` | Test Kitchen | Testküche | researches recipes |

One build slot per player (two from Test Kitchen recipe Warp Wrapping 3, see below) with a queue of up to 6 builds (plus up to 4 catch-up slots, §5) that start one after another (levels of the same building in order; paid when queued), one recipe slot, one garage job. The queue, the catch-up crew and the backroom (§5) are what let a once-a-day player keep up (§10.3). Build times grow from 30 s (level 1 of the first buildings) to about 8 h (top levels). Costs and times are integer tables in `packages/sim/src/content.ts`, generated by integer recurrences (for example `t[L+1] = t[L] * 3 / 2`), never with floats. The exact numbers come out of the balance lab (§10.3); the targets are fixed here.

**Kiosk level** = sum of all building levels / 3, rounded down, at least 1. It drives unlocks and the size of swarms aimed at you.

### 3.3 Vehicles (4)

| id | EN | DE | Shape | Role |
|---|---|---|---|---|
| `zip` | Zip Scooter | Flitzroller | a spoon with a wheel | fast; serves 4 Nomlings at a rush; carries a small gift |
| `truck` | Snack Truck | Snacklaster | a donut on wheels | big cargo for gifts and moon claims |
| `barge` | Freezer Barge | Kühlkahn | an ice-cream tub with fins | hauls goods to the Vending Machine and to Big Orders |
| `drone` | Jingle Drone | Bimmeldrohne | a bell with propellers | calms 6 Nomlings without using stock (unlocked by the recipe Jingle Theory) |

Vehicles are owned, never destroyed. A vehicle on a trip is busy until it is back home. Fleet limits grow with the Scooter Garage: Zips `3 + 70 % * (garage - 1)` (3 to 9), Jingle Drones `1 + garage / 4`, Trucks and Barges `2 + garage`. The limits are the main lever of swarm difficulty (§10.3).

### 3.4 Test Kitchen recipes (5 lines, levels 1..5)

| id | EN | DE | Effect per level |
|---|---|---|---|
| `fizzier` | Fizzier Fizz | Sprudeliger Sprudel | +10 % Fizz and Crumbs production |
| `shelves` | Bigger Shelves | Größere Regale | +15 % storage cap |
| `warp` | Warp Wrapping | Warp-Verpackung | +10 % vehicle speed; level 3 adds a second build slot |
| `jingle` | Jingle Theory | Bimmelkunde | level 1 unlocks Jingle Drones; +1 Nomling calmed per drone per level |
| `loyalty` | Loyalty Cards | Stempelkarten | 5 % of served Nomlings become regulars per level |

### 3.5 Regulars

Each regular gives **+0.5 %** production on Fizz and Crumbs, capped at +50 % (100 regulars). Regulars are per player and stay for the season. Seasons reset them.

### 3.6 Nomling swarms (the core event)

- **Schedule.** The season seed `S` = FNV-1a 32 of the `season` event id. Swarm `k` arrives at `T_k = seasonStart + sum_{i<=k} gap_i` where `gap_i` = 6 h + `rng(S, i) mod 2 h` (6 to 8 h). Its target and size are **decided** at `T_k - 4 h` and it is **announced** (shown) at `T_k - 3 h` (`T_k - 4 h` after Glass Front); before that the client does not show it.
- **Target.** At the decision, the candidates are players with at least one valid `act` in the 48 h before `T_k - 4 h`, sorted by mxid. Target = `candidates[rng(S, k, "target") mod n]`. A player who was targeted by swarm `k-1` is skipped when there is another candidate. No candidates: the swarm is skipped.
- **Size.** `N = (10 + 3 * day) * (100 + 15 * (active - 1)) / 100`, then capped at `8 * kioskLevel(target) + 10`. `day` = whole days since season start, `active` = number of candidates. Integer math.
- **Help window.** Any player may send Zip Scooters (and the target may also use Jingle Drones) to the rush. A helper scooter counts only if it **arrives at least 2 min before `T_k`**: `launchTs + travel(from, target) <= T_k - 120 s`. The UI locks the send button when that is no longer possible. Scooters return home at `T_k + travel`.
- **Resolution at `T_k`** (folded by every client in the same way):
  1. `calmed = drones * (6 + jingleLevel)` (target's drones that are at home at `T_k`).
  2. `capacity = 4 * (target's zips at home + helper zips that arrived)`.
  3. `stockServes = min(fizz / 1000, crumbs / 2000)` from the target's shelves at `T_k`.
  4. `served = min(N - calmed', capacity, stockServes)` where `calmed' = min(calmed, N)`; the stock used is `served * (1 fizz + 2 crumbs)`.
  5. `unserved = N - calmed' - served`.
- **Outcome.** Served Nomlings pay out Star Jam (`served * 400` milli-units, `C.SERVE_JAM`) and Vending Machine points for the room (`served`), split: target 60 %, helpers 40 % in proportion to the scooters they sent (largest remainder, ties by mxid); with no helpers the target gets all of it. Neighbour-kiosk scooters take a helper share that nobody receives. `served * loyaltyLevel * 5 / 100` become the target's regulars. **Unserved** Nomlings nibble `min(unserved * 3000, 30 % of the target's stored Fizz and Crumbs)` (each resource capped separately). Buildings and vehicles are never touched.
- **Fully served** (`unserved == 0` and `N > 0`): a confetti card for everyone, "Happy Crowd" for the target.
- **Final only after grace.** A swarm result counts as final when local now `>= T_k + 60 s` (E2EE delay). Before that the UI shows "The crowd is being served..." and the result can still change.

### 3.7 Gifts

`gift {to, fizz, crumbs, jam, by: "zip"|"truck"}`: the sender pays at its own `ts`, needs a free vehicle with enough room (zip 200 units, truck 2000 units total), and the cargo lands at `ts + travel`. The vehicle comes back at `ts + 2 * travel`. Landed goods go to the receiver's shelves up to the cap; overflow is lost and shown on the gift card. At most 6 gifts per player per 24 h.

### 3.8 Big Orders (grafted from Crumbstar)

- `order.open {moon, departIn}`: opens a Big Order to one of the far moons on the map, `departIn` in 10 min..6 h. Costs the opener 1 Barge (committed). At most one open order per player.
- `order.join {order, barges, zips}`: before the departure time, any player adds vehicles (barges count 3, zips count 1, max 6 barges + 10 zips per player per order).
- At departure everything leaves together; it returns at `depart + 2 * travel(moon)`. The reward is computed from `rng(S, orderId)`: `jam = units * (600 + rng mod 400)` milli-units, times a joiner bonus of `100 + 50 * (players - 1)` % (capped at 200 %, so 3 joiners double the Star Jam per unit, §10.3), split in proportion to units (largest remainder, ties by mxid). A small seeded chance (1 in 10) adds a fun find (cosmetic sticker) for everyone on board.
- An order with only the opener still flies (solo works).

### 3.9 Moons and map

- 12 moons per season, positions and bonuses from `S`. Your pocket planet sits at a position derived from `hash(S, mxid)`. Travel time = distance * baseSpeed / (100 + 10 * warpLevel) %.
- `claim {moon}` with a Snack Truck trip and a cost in Crumbs. The first valid claim by `(ts, event_id)` that **arrives** first wins (the arrival time decides, ties by event id). Losers get their truck and cost back. Each moon gives +8 % to one resource. Max 3 moons per player.
- 4 of the 12 are far "order moons" that cannot be claimed; Big Orders go there.

### 3.10 The Galaxy's Biggest Vending Machine (megaproject)

Five stages, filled by `contribute {fizz, crumbs, jam, barges}` trips (a barge carries 3000 units; goods land at `ts + travel(depot)`) plus the Vending Machine points from served swarms.

| stage | EN | DE | Room bonus for the rest of the season |
|---|---|---|---|
| 1 | Base Plate | Bodenplatte | +5 % production for everyone |
| 2 | Coin Slot | Münzschlitz | +10 % vehicle speed |
| 3 | Glass Front | Glasfront | swarm announce time 3 h → 4 h |
| 4 | Spiral Shelves | Spiralregale | +20 % storage cap |
| 5 | The Big Button | Der Große Knopf | the machine is finished |

Points: 1 per 10 Fizz or Crumbs, 1 per Star Jam, 1 per served Nomling. Stage costs (points) are `[400, 2700, 7200, 14000, 25000]`, times `100 + 34 * (active - 1)` % where `active` = players with a valid act in the last 3 days (at least 1), evaluated when points arrive. A solo room and a room of 8 both have a fair race (§10.3).

**Day 21: the Grand Glutton.** At `seasonStart + 21 d` the season ends. Finished machine: the Glutton gets the snack of its life, smiles and becomes the co-op mascot (it waddles around the next season's map, cosmetic). Not finished: the Glutton snacks on the half-built machine, burps and floats away. Either way there is a recap card (served Nomlings, gifts, Big Orders, stages, top helper) and the next season can be founded.

### 3.11 Rules the fold enforces (never trust the client)

- A command is valid only if it is affordable and allowed **in the sender's state at its own effective time**. Invalid commands are dropped in the same way on every client, and the sender's UI shows "That did not go through" once its echo is folded.
- **Effective time** = `origin_server_ts`. All acts are sorted by `(ts, event id)`, so it is non-decreasing per sender. Happenings at the same time run in a fixed order: checkpoint activation, finished jobs, landings, order departures, swarm decisions, swarm resolutions, vehicles home, then acts.
- Commands with `ts` later than local now + 5 min are held (not shown, not applied) until local now passes them; they never change anyone's past.
- Rate cap: at most 12 `act` events per sender per 10 min (a 13th act is dropped whole) and at most 8 commands per `act` (extra ones are cut).
- Each command has a `cid` (`<deviceRand8>:<counter>` from a persisted counter). A repeated `cid` from the same sender is dropped (exactly-once, playbook B4 S3).
- Nobody writes another player's state. Shared things (swarm outcomes, Vending Machine progress, moon owners, Big Order rewards) are derived.

---

## 4. Core loop

A visit, portrait phone (380x700 is the design size):

1. **Open.** The client folds the room up to "now" from timestamps. Resources count up to their new values, builds that finished while you were away pop with a springy sound, vehicles roll home.
2. **What's ready** (the strip under the planet scene, at most 4 rows): "Fizz Well 3 is done, tap!", "Tom's gift landed: 120 Crumbs", "Rush alarm: 46 Nomlings reach Mia's kiosk in 2 h 10 min. Send scooters?", "Big Order to Moon Bramble leaves in 25 min".
3. **Queue** one building and one recipe, and order a few vehicles.
4. **Help** (Co-op card): send Zips to a rush, join a Big Order, gift a crate, contribute to the Vending Machine.
5. **Leave.** Your commands are batched into one `act` event (or a few). Nothing needs you to stay.

Bottom tab bar, 4 tabs: **Kiosk** (planet scene + What's ready + build list), **Garage** (vehicles + recipes), **Co-op** (rushes, Big Orders, gifts, Vending Machine, room list), **Map** (moons, travel lines, swarm tracks).

### 4.1 Shift Card (daily, stars)

Three small daily tasks per player, derived from `hash(S, mxid, utcDay)` when the player first acts that UTC day. The first is always "queue a build"; two more come from the pool of what the kiosk level allows (make vehicles, help a rush, send a gift, research, claim a moon, open or join a Big Order, contribute); help and gift only when someone else is in the room. Each done task = 1 star for the day (0..3), reported via `io.marcade.progress`. Each task gives 2 Star Jam and a reason to come back without punishing a missed day.

---

## 5. Levels and progression

- **Kiosk level** (§3.2) is the player's level for `io.marcade.progress`.
- **Unlocks by kiosk level**: 1 Fizz Well, Crumb Quarry, Hamster Wheel, Shelves, Zip; 2 Scooter Garage upgrades, Test Kitchen; 3 Snack Truck, moon claims; 4 Star Jam Press, Freezer Barge, Big Orders; 5 Jingle Theory (Jingle Drone).
- **Start**: 300 Fizz, 300 Crumbs, Shelves 1, Scooter Garage 1, 2 Zip Scooters.
- **First session** (about 5 minutes, solo): three builds finish within it (30 s, 45 s, 70 s), the first Zip is built, and a small **practice swarm** (6 Nomlings, derived, not part of the schedule) arrives 3 minutes after your first valid `act` so the core idea is felt at once. It can only be served (the two starting Zips can serve all 6); there is no nibble and no Vending Machine points.
- **Season** = 21 days. Everything resets at the next season except cosmetics (stickers, kiosk sign colour, mascot) and medals.
- **Catch-up for quiet players**: swarms target only active players, nibbles are capped at 30 %, and gifts land at full value, so a once-a-day family never falls out of the game. Two rules close the level gap (both read only the player's own state and the time, so every fold, from the full log or from checkpoints, agrees):
  - **Catch-up crew** (DE: Aushilfe). `PACE[d]` (`content.ts`) is the kiosk level a twice-a-day player has at the start of season day `d`. A kiosk `b` levels below it gets `min(b, 4)` extra build-queue slots, and its builds cost and take `min(10 * b, 30)` % less (integer, rounded down). A kiosk visited 2 or 4 times a day is rarely below the pace, so almost nothing changes for it (the §10.3 targets still hold). It also helps late joiners.
  - **Backroom** (DE: Hinterzimmer). From 21 h after a player's last valid `act`, production that no longer fits the Shelves is stacked in the backroom, up to the Shelves cap again (stock up to 2x the cap). It is plain stock when the player comes back; production waits until the stock is under the cap again. Closed form: the stock grows to the cap until `lastAct + 21 h`, then to 2x the cap.
  - The Kiosk tab says so in a mint card ("Catch-up crew: ...", "Welcome back! ..."), and the queue header shows `used/max`.

---

## 6. Room play (no server)

The room timeline is the authority. Each client folds the same events into the same state.

- **Deterministic fold** in `packages/sim/src/fold.ts`: all valid events, sorted globally by `(effective ts, event_id)`. Between events, each player's resources grow in closed form: `rate * (t - t0)`, capped by storage and power, in integer milli-units per minute. Build completions, vehicle arrivals, swarm times and order departures are computed in closed form; nothing ticks. The client's `Date.now()` only picks which `t` to show (plus a dev `&clock=+72h` shift).
- **Background tabs and sleeping phones** recompute from timestamps on `visibilitychange`, never from elapsed ticks.
- **Pending commands** (sent, echo not yet seen) are drawn as "sending..." with id `~pending-*`; they never go into digests or checkpoints.
- **Races**: moon claims (earliest arrival, then event id), the season founding (lowest `(ts, event_id)`), duplicate joins (first per sender per order). Tie-break tables are tested symmetrically.
- **Partial history over 21 days.** Element answers `read_events` only from its loaded timeline (about 20 events), and new E2EE members cannot decrypt the past. So:
  - every player writes a **checkpoint** of their own state as the `io.kosmo_kiosk.kiosk` state event (`state_key` = mxid) at most once per 10 min while playing and always when leaving (visibility hidden);
  - the fold restarts from the newest checkpoint per player: the room-wide part comes from the earliest checkpoint (the base), each player is **frozen** until its own checkpoint's `at` and then continues from it. Acts of a frozen player only count for their effects on others (gifts, help, claims, orders, contributions), and only the commands its own fold applied (cid in its `cids` ring); trips replayed that way take their times from its checkpoint or its `warpAt`. Effects aimed at a frozen player are applied at its activation unless its `credited` ring already has them. Guarantee (tested over many seeds): with the full log, any set of checkpoints gives exactly the full replay; with a consistent cut (all checkpoints at one time) checkpoints + tail give exactly the full replay. With staggered checkpoints and a missing log, effects of the missing acts that already finished can be lost (add-only, never invented);
  - a per-room localStorage cache (`kosmo.room.<user>|<room>`, digest shape) makes reopening instant;
  - **hello + digest** as in Sorting Socks: ranked responder delay `500 + rank * 2500 + jitter`, rank ≤ 4, cancelled by another digest, at most one digest per 10 s, hello at most once per 20 s, sent again while data is still missing (backoff 20 s, 40 s, ... up to 5 min; 5 timer retries, then only when a peer's event arrives); a hello read at load that no digest answered yet (≤ 10 min old) is answered too; in an encrypted room without a known season "found" waits 25 s and a second hello, and never while checkpoints or acts show a season the client cannot see; the digest is sent after a join so E2EE newcomers get its key;
  - where the full history from a checkpoint's base is available, the client re-folds and compares `hash`; a mismatch sets a flag in the `?debug=1` overlay. Merges are add-only and never replace a longer fold with a shorter one.
- **State vs timeline fallback**: read `m.room.power_levels` up front; if the player cannot send `io.kosmo_kiosk.kiosk` state, send the same content as a timeline event of that type and set `stateBlocked`. Admins get a one-time "Let everyone save" button (MSC2974 power-levels capability requested only then). In the cabinet, the type is listed under `send.state_event`, which sets it to power level 0.
- **Solo**: swarm size, Vending Machine cost and Big Order rewards all scale to the active count, which is at least 1. Two **neighbour kiosks** (pure sim bots "Oma Plum" and "Zork & Zork", derived from `S`, no events) sometimes send a helping scooter to a solo player's rush (`rng(S, k, "bot") mod 3 == 0`, at most 4 zips).
- **Local test**: `?mode=local&name=A` and `&name=B` in two tabs (BroadcastChannel `kosmo_kiosk` plus a shared localStorage log `kosmo.local.log`, last 1500 events). `&clock=+72h` shifts "now".

### 6.1 Event types (exact)

All content carries `v: 1`. Every `parse*` validates types, ranges and lengths and drops anything unknown or oversized (max 4 KB per event). Unknown `v` is ignored.

| type | kind | content |
|---|---|---|
| `io.kosmo_kiosk.season` | timeline | `{v:1, n}`: season number `n` (1..9999). The first valid one by `(ts, event_id)` with `n = previous + 1` (or 1) after the previous season's end founds the season; `S` = FNV-1a of its event id, `seasonStart` = its ts. |
| `io.kosmo_kiosk.act` | timeline | `{v:1, season, to?, cmds:[Cmd] (1..8)}`. `to` (mxid) is set only when the batch contains a gift or a rush help for exactly one other player (used by the cabinet notification rule). |
| `io.kosmo_kiosk.kiosk` | state, `state_key` = own mxid (timeline fallback) | Checkpoint: `{v:1, season, at, lastId, player{...own state incl. res, frac, bld, rcp, veh, builds, research, make, trips, regulars, moons, contrib, stats, shift, swLog, warpAt}, shared{machine, swarms, orders, lastAct}, credited[], cids[], hash, ts}` (`Checkpoint` in `packages/sim/src/types.ts`, max 24 KB) |
| `io.kosmo_kiosk.news` | timeline | `{v:1, season, k:"rush"|"stage"|"order"|"thanks", ref}`. Pure nudges for the widget's feed and notifications. The fold ignores them; at most 1 per sender per 30 min. |
| `io.kosmo_kiosk.hello` | timeline | `{v:1}` |
| `io.kosmo_kiosk.digest` | timeline | `{v:1, re?, season, seasonEv, kiosks{mxid: Checkpoint}, acts[]}` |

`Cmd` (each with `cid` string ≤ 24):

| `k` | fields |
|---|---|
| `build` | `b` (building id) |
| `research` | `r` (recipe id) |
| `make` | `veh` (vehicle id), `n` 1..20 |
| `cancel` | `q` (`"build"|"research"|"make"`), refunds 50 % |
| `help` | `swarm` (k), `zips` 1..20 |
| `gift` | `to`, `fizz`, `crumbs`, `jam` (units, 0..5000), `by` |
| `claim` | `moon` 0..11 |
| `order.open` | `moon`, `departIn` (s, 600..21600) |
| `order.join` | `order` (event id of the `act` that opened it + `#index`), `barges` 0..6, `zips` 0..10 |
| `contribute` | `fizz`, `crumbs`, `jam` (units), `barges` 1..10 |
| `look` | `sign` 0..7, `awning` 0..7, `name` ≤ 20 chars |

There is no `collect` command: production is credited by the fold automatically.

Checkpoint field rules: `at` = effective ts the checkpoint is valid for; `lastId` = last own event folded; `trips` ≤ 64 entries; `credited` = ring of the last 200 incoming effect ids; `cids` = ring of the last 200 applied command ids; `frac` = production remainders (so restarting is exact); `warpAt` = completion times of Warp Wrapping levels (exact speeds for replayed trips); `shared` = the room-wide part as this fold saw it (machine, the last 6 swarms, open and flying orders, activity); `hash` = FNV-1a over canonical JSON of the checkpoint without `hash` and `ts`; `ts` = client clock, used only to pick the newer copy. Digest limits: 60 kiosks, 400 acts and 60 KB in total (checkpoints first, then acts newest first, `prefer` puts unsettled orders and claims in front). Merge is add-only.

Medals and progress are custom `fromWidget` actions, not events: `io.marcade.medal {id, name, icon}` and `io.marcade.progress {stars, level}`, always `.catch(() => undefined)`, each medal at most once per session.

### 6.2 Capabilities (final list, goes to `apps/widget/CAPABILITIES.md`)

```
io.element.requires_client
org.matrix.msc2762.send.state_event:io.kosmo_kiosk.kiosk
org.matrix.msc2762.receive.state_event:io.kosmo_kiosk.kiosk
org.matrix.msc2762.receive.state_event:m.room.member
org.matrix.msc2762.receive.state_event:m.room.power_levels#
org.matrix.msc2762.receive.state_event:m.room.create#
org.matrix.msc2762.receive.state_event:m.room.encryption#
org.matrix.msc2762.send.event:io.kosmo_kiosk.season
org.matrix.msc2762.receive.event:io.kosmo_kiosk.season
org.matrix.msc2762.send.event:io.kosmo_kiosk.act
org.matrix.msc2762.receive.event:io.kosmo_kiosk.act
org.matrix.msc2762.send.event:io.kosmo_kiosk.kiosk
org.matrix.msc2762.receive.event:io.kosmo_kiosk.kiosk
org.matrix.msc2762.send.event:io.kosmo_kiosk.news
org.matrix.msc2762.receive.event:io.kosmo_kiosk.news
org.matrix.msc2762.send.event:io.kosmo_kiosk.hello
org.matrix.msc2762.receive.event:io.kosmo_kiosk.hello
org.matrix.msc2762.send.event:io.kosmo_kiosk.digest
org.matrix.msc2762.receive.event:io.kosmo_kiosk.digest
```

Plus, only when `clientId` is `io.element.web` or empty: the layout state `io.element.widgets.layout` (key `""`), as in Sorting Socks. Requested synchronously at module load, before `api.start()`. Never `m.room.message` or `m.room.encrypted`.

### 6.3 Cabinet notification rules

```
{ "type": "io.kosmo_kiosk.act",  "when": "content.to == me", "text": "{sender} sent scooters or a gift to your kiosk 🛵" }
{ "type": "io.kosmo_kiosk.news", "when": "sender != me",     "text": "{sender}: news from the Late Shift 🏪" }
```

---

## 7. Medals

Reported via `io.marcade.medal` with the localised name and the emoji.

| id | EN | DE | Earned when | Icon |
|---|---|---|---|---|
| `open_all_night` | Open All Night | Rund um die Uhr | Your first Fizz Well and Hamster Wheel are built. | 🏪 |
| `happy_crowd` | Happy Crowd | Glückliche Kundschaft | A swarm at your kiosk is fully served (the practice swarm counts). | 🥳 |
| `just_in_time` | Just in Time | Gerade noch rechtzeitig | Your helper scooters arrive at a friend's rush with less than 10 min to spare. | 🛵 |
| `good_neighbour` | Good Neighbour | Gute Nachbarschaft | You helped at 5 rushes at other players' kiosks. | 🤝 |
| `gift_basket` | Gift Basket | Geschenkkorb | 10 of your gifts have landed. | 🎁 |
| `big_order_crew` | Big Order Crew | Großbestellungs-Crew | You opened or joined a Big Order with at least 2 players. | 🚚 |
| `moon_flags` | Moon Collector | Mondsammler | You own 3 moons. | 🌙 |
| `mad_chef` | Mad Chef | Verrückte Küche | 5 recipe levels finished in the Test Kitchen. | 🧪 |
| `regulars_table` | Regulars' Table | Stammtisch | 100 Nomlings became your regulars. | ☕ |
| `jingle_master` | Jingle Master | Bimmelmeister | A swarm at your kiosk is calmed completely by Jingle Drones. | 🎶 |
| `vending_legend` | Vending Legend | Automatenlegende | The room finishes the Vending Machine before day 21 and you contributed to the last stage. | 🏆 |

Progress: `io.marcade.progress {stars, level}` after every change. `level` = kiosk level (1..9999). `stars` (0..3) = today's Shift Card tasks done. (The challenge chat card keeps only 0..3, see playbook Part C §0.)

---

## 8. Look

- **Layout, portrait first.** Top 40 %: the **planet scene**: your pocket planet as a squishy, slightly wobbling ball with a face, your kiosk on top (neon sign, striped awning, shelves you can see through the window), the hamster in its wheel, vehicles parking and rolling out, Nomlings drifting in from the edge when a swarm is near, a dotted track and a countdown bubble. Below: the **What's ready** strip, then the active tab's cards. Bottom tab bar (4 tabs, ≥ 48 px targets, safe-area insets). Landscape (≥ 5/4): scene left, cards right. Rules for Element's short pinned drawer (scene shrinks to a 120 px band).
- **Style**: the Sorting Socks recipe with its own palette. Everything drawn in code (Pixi + canvas, 100-unit design space), one ink weight for outlines, one for details. Night-shop palette: ink `#231a33`, paper `#fff4e3`, night sky `#2b2f63`, neon pink `#ff5fa2`, neon mint `#5ff2c3`, fizz blue `#7fd3ff`, crumb gold `#f2b84b`, star jam purple `#9b5cff`.
- **Nomlings**: round fluffy balls (a jittered outline for fur), two wobbly antennae with glowing tips, big eyes, a tiny mouth that opens wide when served. Six fur colours, each with ONE bold mark (stripes, dots, diamond, zigzag, star, heart) for colour-blind players. Faces as layers: hungry, happy, chewing, sleepy, cheering. A crowd is drawn as at most 24 sprites plus a number bubble, whatever `N` is (readability over spectacle).
- **The Grand Glutton**: a moon-sized Nomling that peeks over the horizon of the Map from day 14, getting closer each day.
- **Players' kiosks**: sign colour and awning pattern (8 each) chosen by the player; your name in a neon font on the sign.
- **Vehicles**: spoon scooter, donut truck, ice-cream-tub barge, bell drone; each with a little face that blinks.
- **Life**: damped springs (squash K≈380, tilt K≈260, damping ≈ 0.3), rare idle life (a blink, the hamster runs faster when power is short of demand, the neon sign flickers once), press squash on every DOM button, "flyers" from a finished build to its counter (max 4), confetti and a shockwave for a fully served swarm, a crumb puff and a sad sign droop for a nibble.
- **Reduced motion** stops idle life and wobble and cuts tweens to ≤ 60 ms. Every state is readable with sound off.
- **Fonts**: bundled via `@fontsource` (a rounded display face such as Fredoka for titles and the neon sign, Nunito for text). No CDN.
- **Icon**: a Nomling with its antennae glowing, peeking over a tiny neon kiosk counter, on night blue. `color #ff5fa2`, `background #2b2f63`.

## 9. Sound

- WebAudio only, no files. One lazy `AudioContext`, started by the first tap ("Open the shop" button on the splash); on iOS a 1-sample buffer inside the gesture; resumed on every gesture, suspended when hidden.
- Short clips rendered once with `OfflineAudioContext` and cached: cash-register ding (served), the shop jingle (a 4-note doorbell motif of our own, raised a semitone per Vending Machine stage), Nomling squeaks (three pitches, a little vibrato), chewing crunch (filtered noise bursts), fizz (a high-passed noise sweep), scooter whoosh (noise through a moving band-pass), hamster wheel squeak, build pop, gift landing "plonk", the Glutton's deep, friendly burp (a pitched-down squeak with a sub tone).
- A quiet night-shop ambience bed (a soft hum and a fridge buzz) at −24 dB under everything, off by default on phones.
- Rules: UI blips 6 dB below event sounds, clip peaks ≤ −1 dBFS, 30 Hz high-pass, harmonics on low sounds for phone speakers. Mute and volume (square curve) in settings, stored per device (`kosmo.mute`, `kosmo.vol`).

---

## 10. Code shape

### 10.1 Workspace

The Sorting Socks workspace, with `e2e/` as its own npm project (Antastic style):

```
packages/sim/src/  types.ts (the contract), math.ts (idiv, isqrt, largest remainder: the only file with `/`),
                   rng.ts (mulberry32 + mixSeed + rngAt), hash.ts (FNV-1a, canonical JSON),
                   content.ts (buildings, recipes, vehicles, integer cost and time tables, all constants C),
                   season.ts (seed, founding race, moons, home positions, travel), economy.ts (closed-form production, power, caps),
                   swarm.ts (schedule, target, size, resolution), apply.ts (command validation: builds, gifts, help,
                   claims, orders, contribute), machine.ts (stages, points), fold.ts (Folder: global fold, happenings,
                   checkpoint restart), cmd.ts (parseAct, parseCmd, actContent), checkpoint.ts (parse/newer), digest.ts,
                   shift.ts (daily Shift Card), medals.ts (medals + progressOf), diff.ts (fx for the renderer),
                   bots.ts (player bots; neighbour kiosks are in swarm.ts), lab.ts (season simulator)
apps/widget/src/   main.ts, clock.ts, state.ts (Store: fold, pending, checkpoints, news),
                   net/room.ts (MatrixRoom + LocalRoom), net/sync.ts (hello + digest), net/power.ts,
                   net/capabilities.ts, net/marcade.ts, audio/engine.ts, audio/clips.ts,
                   render/scene.ts (Pixi planet scene), render/nomlings.ts, render/map.ts,
                   ui/app.ts (tabs and cards), ui/ready.ts (What's ready), ui/{fx,motion,fullscreen}.ts,
                   art/draw.ts, i18n.ts (typed: a missing DE key fails tsc)
tools/balance/     time-warp simulator (see 10.3)
e2e/               standalone Playwright: local.spec.ts (two tabs: build, rush help, gift, Big Order,
                   season end with the clock shift, late join, reload), sizes.spec.ts, element.spec.ts
                   (real Element 2p plain + E2EE, late join, reload)
```

### 10.2 Sim rules

- No `Math.random`, no `Date`, no floats in the sim (lint rule + a test that greps `packages/sim/src`). All randomness from `rng(S, ...)`.
- The sim decides, the renderer only shows: `fold()` returns a state; `diff(prev, next)` returns `fx[]` (pop, land, served, nibbled) for the renderer.
- Fold performance: memoise per player from the newest checkpoint; a late event with an earlier ts triggers a recompute from the nearest checkpoint before it. Target: 21 days × 8 players × 30 acts/day folds in < 50 ms on a mid phone.

### 10.3 Balance lab and pinned targets

`npx tsx tools/balance/src/run.ts --players 1,3,6 --rhythm 1,2,4 --seeds 16` simulates a full 21-day season with bots (`packages/sim/src/bots.ts`, one source of truth) visiting 1, 2 or 4 times per day at seeded times. Output: `reports/<date>/report.md` with SE per cell. Targets, pinned as unit tests in `packages/sim/test/balance.test.ts` (fast subset):

- First session: 3 builds finish within 5 min; the practice swarm is servable.
- Vending Machine stage 1 on day 2 to 3 (3 players, 2 visits/day).
- Machine finished between day 15 and 20 (3 players, 2 visits/day); solo with 2 visits/day finishes by day 21 in ≥ 60 % of seeds; 6 players with 1 visit/day finish in ≥ 70 %.
- Swarms: with no help, a player at 2 visits/day fully serves 40 to 60 % of swarms; with one helper it rises above 75 %.
- A once-a-day player never loses more than 30 % of stock to one swarm (hard rule) and is about 2 (at most 3) kiosk levels behind a 4-a-day player on day 7 thanks to the catch-up crew and the backroom (soft target, pinned in `catchup.test.ts`: max 3, mean <= 2.5 over 12 seeds).
- Star Jam from Big Orders with 3 joiners is ≥ 2× the solo order per unit.

---

### 10.4 Balance results (step 1)

`npx tsx tools/balance/src/run.ts --players 1,3,6 --rhythm 1,2,4 --seeds 16` (reports/2026-12-27/report.md), mean ± SE:

| players | visits/day | stage 1 (day) | finished | finish day | full serve, alone | full serve, helped |
|---|---|---|---|---|---|---|
| 1 | 2 | 3.0 ± 0.1 | 100 % | 19.5 ± 0.1 | 92 % | 100 % |
| 3 | 2 | 2.8 ± 0.1 | 100 % | 15.7 ± 0.1 | 50 % | 99 % |
| 6 | 1 | 8.4 ± 0.1 | 100 % | 19.8 ± 0.1 | 0 % | 49 % |

All hard targets of §10.3 hold and are pinned in `balance.test.ts`. Open points for later tuning:

- Soft target missed in step 1: a once-a-day player was 5 to 6 kiosk levels behind a four-times-a-day player on day 7. Fixed after the cabinet step by the catch-up crew and the backroom (§5), see 10.5.
- Once-a-day players almost never serve a swarm alone (0 to 28 %); the size formula grows with the active count. A solo once-a-day room does not finish the machine.
- Solo rooms are easy on swarms (92 %) thanks to the smaller size and the neighbour kiosks.

### 10.5 Balance results (catch-up, after the cabinet step)

Same grid (reports/2026-12-28/report.md). The lab now lets a visit send up to three acts when an act is full (8 commands), like a player who keeps tapping, and the bots fill the catch-up slots (a second level of one building only in a catch-up slot).

| players | visits/day | stage 1 (day) | finished | finish day | level day 7 (was) |
|---|---|---|---|---|---|
| 1 | 1 | 2.7 ± 0.0 | 0 % | - | 19.3 (16.0) |
| 1 | 2 | 2.8 ± 0.1 | 100 % | 19.4 ± 0.1 | 20.8 (20.8) |
| 1 | 4 | 1.8 ± 0.1 | 100 % | 15.8 ± 0.1 | 21.6 (21.8) |
| 3 | 1 | 2.7 ± 0.0 | 100 % | 18.0 ± 0.1 | 19.5 (16.0) |
| 3 | 2 | 2.6 ± 0.0 | 100 % | 15.6 ± 0.1 | 20.9 (20.8) |
| 6 | 1 | 2.9 ± 0.1 | 100 % | 16.8 ± 0.0 | 19.6 (16.0) |

Mixed room (one once-a-day, one 4-a-day player, 24 seeds): the gap on day 7 is 1 to 3 levels, mean 2.2 (was 5 to 6). The other §10.3 targets still hold. A solo once-a-day room still does not finish the machine.

## 11. What "done" means (v0.1)

All boxes in the playbook's "A new game is done when ..." list, plus:

- [ ] `npm test` green, including: same events give the same state hash; the fold gives the same state for any arrival order (shuffle test over 500 permutations) and with late events that have an earlier ts; replay from full log == replay from checkpoint + tail; `parseAct`/`parseCmd`/`parseCheckpoint`/`parseDigest` reject oversized and malformed input; unaffordable or rule-breaking commands are dropped; repeated `cid` is dropped; rate caps hold; swarm schedule and targets are identical for the same seed and skip inactive players; helper scooters that would arrive later than `T - 2 min` do not count; nibble never exceeds 30 %; moon claim and season founding races are order-independent; Big Order split is exact (largest remainder); Vending Machine stages and costs scale with active players; balance targets in §10.3; no float, `Math.random` or `Date` in `packages/sim/src`.
- [ ] `npm run typecheck` and `npm run build -w @kosmo/widget` green; `dist/` loads nothing from other hosts; CSP as in the playbook; `base: "./"`; no client-side routes.
- [ ] Scope as cut: 3 resources + Hum, 7 buildings, 5 recipe lines, 4 vehicles, 12 moons, swarms, gifts, Big Orders, the Vending Machine, the daily Shift Card. No trade market, no chat of its own, no parallel seasons.
- [ ] Audio starts only after "Open the shop"; mute plus reduced motion leave the game fully playable.
- [ ] Every visible string in EN and DE ("du"), checked at 380x700 and 1280x720.
- [ ] Two local tabs: build, help a rush, gift, Big Order, season end via the clock shift, medals reported once.
- [ ] Real Element, plain and E2EE rooms: two players exchange gifts and rush help; a late joiner and a reload catch up via checkpoint + digest; no uncaught errors, no CSP violations.
- [ ] Original: own name, Nomlings, the Late Shift, the Grand Glutton, the Vending Machine, art and sound in code. No war, no raids, no names, numbers or formulas from any existing game.
- [ ] Nothing pushed, tagged, deployed or published. The cabinet integration (Part C of the playbook) follows as a separate step with its own checklist.
