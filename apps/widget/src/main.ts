/*
 * Kosmo Kiosk - entry (placeholder until step 2). The room connection will be created
 * synchronously at module evaluation, as in Sorting Socks.
 */
import { C } from "@kosmo/sim";

const s = document.getElementById("splash");
if (s) s.textContent = `Kosmo Kiosk - season of ${C.SEASON_DAYS} days`;
