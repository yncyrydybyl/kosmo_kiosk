# Kosmo Kiosk e2e

Standalone Playwright project (its own `node_modules`, so Playwright never reaches the workspaces).
All specs test `apps/widget/dist` served by `lib/serve.ts` with the production CSP from
`deploy/nginx/default.conf.template`, so build first: `npm run build -w @kosmo/widget`.

| Spec | Project | What |
|---|---|---|
| `tests/local.spec.ts` | `local` | Two tabs in one context (`?mode=local`), one fake clock: found, join, build, gift, rush help, Big Order, late join, reload, medals reported once, season end via `&clock=`. Every step checks that all tabs fold to the same state hash. |
| `tests/sizes.spec.ts` | `sizes` | Every screen at 380x700 and 1280x720 in EN and DE: nothing off screen, no clipped labels, no raw i18n keys. Screenshots in `results/`. |
| `tests/element.spec.ts` | `element` | Real Element on the BPC test server, plain and E2EE: two players, build, gifts both ways, late joiner, reload, no errors or CSP violations in the widget. |

```
npm ci
npm test                                   # local + sizes
BPC_AGENT_ID=kosmo-e2e KOSMO_ROLES=alice,bob,dora npm run test:element   # carol of kosmo-e2e cannot log in (half-failed register)
npm run typecheck
```

- Accounts for `element` are read at run time from the bpc-agent state file
  (`BPC_AGENT_ID=kosmo-e2e ./bpc-agent register alice|bob|carol`). They never go into this repo and the
  specs never print them. `KOSMO_ROLES=alice,bob,dora` picks other roles (founder, second, late joiner).
- Each Element login is a MAS session (a device); `lib/element.ts` revokes it when the context closes.
- Rush help is only in `local`: swarms come every 6 to 8 hours of server time.
- Test contract with the widget: `window.kosmo = { store, app, room }` and the `data-testid`s in
  `apps/widget/src/ui/app.ts`. The grind to kiosk level 4 is played by the sim's balance bots
  (`botCmds`) through `store.command`.
- Ports: 4476 (http, local + sizes), 8476 (https, Element). Override with `KOSMO_E2E_PORT` and `KOSMO_E2E_HTTPS_PORT` when they are taken.
