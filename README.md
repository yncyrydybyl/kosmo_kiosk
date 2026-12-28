# Kosmo Kiosk

An ongoing co-op Matrix widget game for the Marcade cabinet: everyone runs a tiny all-night shop on a
pocket planet, serves swarms of hungry Nomlings and builds the Galaxy's Biggest Vending Machine
together before day 21. Design contract: [docs/GAME.md](docs/GAME.md).

```
npm install
npm test              # every workspace runs its own vitest (sim: determinism, rules, balance)
npm run typecheck
npm run dev           # widget on :5176 (step 2)
npx tsx tools/balance/src/run.ts --players 1,3,6 --rhythm 1,2,4 --seeds 16

# e2e (standalone npm project, tests the built dist with the production CSP)
npm run build -w @kosmo/widget
cd e2e && npm ci
npm test                                              # local (two tabs) + sizes (380x700, 1280x720, EN/DE)
BPC_AGENT_ID=kosmo-e2e KOSMO_ROLES=alice,bob,dora npm run test:element   # real Element, 2p, plain + E2EE, late join, reload
```

- `packages/sim` (`@kosmo/sim`): the deterministic engine. No DOM, no Math.random, no Date, no floats.
- `apps/widget` (`@kosmo/widget`): Vite + PixiJS + matrix-widget-api (scaffold).
