# Kosmo Kiosk widget: URL and capabilities

Widget URL (add as a custom widget, e.g. `/addwidget <url>` in Element; the host name is a placeholder until the owner deploys it):

```
https://<host>/?widgetId=$matrix_widget_id&userId=$matrix_user_id&roomId=$matrix_room_id&displayName=$matrix_display_name&theme=$org.matrix.msc2873.client_theme&clientLanguage=$org.matrix.msc2873.client_language&clientId=$org.matrix.msc2873.client_id
```

The game talks to nothing but the Matrix widget API (postMessage to the client). It loads no
fonts, scripts, images or sounds from other hosts, has no analytics, and never sends or reads chat
messages (`m.room.message`) or encrypted events (`m.room.encrypted`) directly.

## Requested at start

Requested synchronously at module load, before `api.start()` (`src/net/room.ts`, list in
`src/net/capabilities.ts`), because Element sends its single capabilities request on iframe load.
`test/capabilities.test.ts` checks that this table, `GAME.md` §6.2 and the code agree.

| Capability | Why |
|---|---|
| `io.element.requires_client` | the room game needs a Matrix client |
| `org.matrix.msc2762.send.state_event:io.kosmo_kiosk.kiosk` | save your own kiosk checkpoint (state key = your user id), so late joiners and reloads find it |
| `org.matrix.msc2762.receive.state_event:io.kosmo_kiosk.kiosk` | read everybody's checkpoints: the fold restarts from them instead of the whole 21-day history |
| `org.matrix.msc2762.receive.state_event:m.room.member` | display names for the kiosk signs and the room list; new members get a digest |
| `org.matrix.msc2762.receive.state_event:m.room.power_levels#` | read only (state key `""`): decide up front whether checkpoints go to room state or to the timeline (no 403 on every save) |
| `org.matrix.msc2762.receive.state_event:m.room.create#` | read only: in room version 12 the creator and `additional_creators` have the highest power without being listed in the power levels, so the creator can save state and use "Let everyone save" |
| `org.matrix.msc2762.receive.state_event:m.room.encryption#` | read only: in an encrypted room a newcomer or new device cannot read the history, so the game keeps asking for a digest and does not offer "Start the Late Shift" before the others had a chance to answer |
| `org.matrix.msc2762.send.event:io.kosmo_kiosk.season` | found a season (the first valid one by server time and event id wins) |
| `org.matrix.msc2762.receive.event:io.kosmo_kiosk.season` | learn the season seed and start time |
| `org.matrix.msc2762.send.event:io.kosmo_kiosk.act` | your commands: builds, vehicles, recipes, rush help, gifts, moon claims, Big Orders, Vending Machine goods, kiosk look |
| `org.matrix.msc2762.receive.event:io.kosmo_kiosk.act` | everybody's commands: every client folds the same acts into the same game |
| `org.matrix.msc2762.send.event:io.kosmo_kiosk.kiosk` | checkpoint as a timeline event where members may not send state (fallback) |
| `org.matrix.msc2762.receive.event:io.kosmo_kiosk.kiosk` | read checkpoints of players who use the fallback |
| `org.matrix.msc2762.send.event:io.kosmo_kiosk.news` | room nudges: "help with my crowd", "join my Big Order", "thanks" (the cabinet turns them into notifications) |
| `org.matrix.msc2762.receive.event:io.kosmo_kiosk.news` | show the room news feed |
| `org.matrix.msc2762.send.event:io.kosmo_kiosk.hello` | "I just opened the game and miss data": asks the others for a digest |
| `org.matrix.msc2762.receive.event:io.kosmo_kiosk.hello` | answer a newcomer (one peer, chosen by a ranked delay) |
| `org.matrix.msc2762.send.event:io.kosmo_kiosk.digest` | what this client knows (checkpoints + recent acts), for late joiners, reloads in busy rooms and new members of E2EE rooms, who cannot read or decrypt older events |
| `org.matrix.msc2762.receive.event:io.kosmo_kiosk.digest` | catch up from somebody else's digest (validated, add-only) |
| `org.matrix.msc2762.send.state_event:io.element.widgets.layout#` / `org.matrix.msc2762.receive.state_event:io.element.widgets.layout#` | optional, only requested in Element (`clientId` = `io.element.web` or missing): maximise the widget where the iframe may not use the Fullscreen API, see below |

## Requested later, only on demand

| Capability | Why |
|---|---|
| `org.matrix.msc2762.send.state_event:m.room.power_levels#` | **not requested at start.** Only when a user who may change power levels presses "Let everyone save" (sets `events["io.kosmo_kiosk.kiosk"] = 0`, nothing else), via MSC2974 renegotiation. |

## Not capabilities: Marcade host actions

Medals and progress are custom `fromWidget` actions, answered only by the Marcade app and refused
(and ignored, `.catch(() => undefined)`) everywhere else:

- `io.marcade.medal {id, name, icon}`: the 11 medals of GAME.md §7, each at most once per session.
- `io.marcade.progress {stars, level}`: stars = today's Shift Card tasks (0..3), level = kiosk level.

## Offline / local mode

Without a widget id, outside an iframe, or with `?mode=local`, the game runs offline: two tabs with
`?mode=local&name=A` and `?mode=local&name=B` share a room through a BroadcastChannel
(`kosmo_kiosk`) and a localStorage log (`kosmo.local.log`, last 1500 events). `&clock=+72h` shifts
"now" (use the same shift in both tabs), `&lang=en|de` picks the language, `&debug=1` adds the
debug overlay. Language order: `?lang=` → saved choice → `clientLanguage` → browser.

## Full screen / maximise

The ⤢ button (top bar, key `F`) picks the first way that works:

1. **Fullscreen API** (`document.documentElement.requestFullscreen()`), when `document.fullscreenEnabled`.
   Element Web/Desktop create the widget iframe with `allowFullscreen = true`, so this is what
   happens there; also when the page is opened directly.
2. **Element room layout**: put this widget into the `center` container of
   `io.element.widgets.layout` (others in `top`/`center` go to `right`, like Element's own maximise
   button; pressing again puts it back). Only where the Fullscreen API is not allowed, only after
   the user approved the layout capability, and only after a confirmation, because it changes the
   layout **for everyone in the room** and needs the power level for state events.
3. **Tip** for the client (Element: pin the widget, then ⤢ in its header; the Marcade Player and
   Element X already show the widget full window). "Open in a new tab" is only offered offline.
