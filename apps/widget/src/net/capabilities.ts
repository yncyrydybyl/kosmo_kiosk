/**
 * Event types and the exact capability list (GAME.md §6.2, apps/widget/CAPABILITIES.md). One list,
 * requested synchronously at module load by MatrixRoom and checked against CAPABILITIES.md by a test.
 */
export const NS = "io.kosmo_kiosk";
export const EV = {
  season: `${NS}.season`,
  act: `${NS}.act`,
  kiosk: `${NS}.kiosk`,
  news: `${NS}.news`,
  hello: `${NS}.hello`,
  digest: `${NS}.digest`,
} as const;
export type EvType = (typeof EV)[keyof typeof EV];

export const POWER = "m.room.power_levels";
export const MEMBER = "m.room.member";
/** room version 12: the creators (sender + additional_creators) have the highest power (net/power.ts) */
export const CREATE = "m.room.create";
/** an encrypted room: newcomers and new devices cannot read the history, so never found a season blind */
export const ENCRYPTION = "m.room.encryption";
/** Element's room widget layout (containers top/right/center; "center" = maximised). */
export const LAYOUT = "io.element.widgets.layout";

const C = "org.matrix.msc2762";
export const REQUIRES_CLIENT = "io.element.requires_client";
/** asked for only later (MSC2974), when an admin presses "Let everyone save" */
export const POWER_SEND = `${C}.send.state_event:${POWER}#`;
export const LAYOUT_SEND = `${C}.send.state_event:${LAYOUT}#`;
export const LAYOUT_RECEIVE = `${C}.receive.state_event:${LAYOUT}#`;

/**
 * The client that hosts the widget, from the MSC2873 `clientId` URL template variable:
 * io.element.web (Element Web/Desktop), io.element.marcade (Marcade Player), io.element.android.x
 * (Element X / cabinet). Empty when the URL lacks it.
 */
export const clientIdOf = (q: URLSearchParams) => q.get("clientId") ?? q.get("client_id") ?? "";
/** Element's layout event only means something in Element Web/Desktop (or an unknown client). */
export const layoutCapable = (clientId: string) => clientId === "" || clientId === "io.element.web";

/** every capability requested at start, in order */
export function capabilities(clientId: string): string[] {
  const out = [
    REQUIRES_CLIENT,
    `${C}.send.state_event:${EV.kiosk}`,
    `${C}.receive.state_event:${EV.kiosk}`,
    `${C}.receive.state_event:${MEMBER}`,
    `${C}.receive.state_event:${POWER}#`,
    `${C}.receive.state_event:${CREATE}#`,
    `${C}.receive.state_event:${ENCRYPTION}#`,
  ];
  for (const t of [EV.season, EV.act, EV.kiosk, EV.news, EV.hello, EV.digest]) out.push(`${C}.send.event:${t}`, `${C}.receive.event:${t}`);
  if (layoutCapable(clientId)) out.push(LAYOUT_SEND, LAYOUT_RECEIVE);
  return out;
}
