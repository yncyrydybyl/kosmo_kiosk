# Serving Kosmo Kiosk

The built widget (`apps/widget/dist`) is static. This folder holds what serves it: an
nginx-unprivileged image with the framing and security headers that a meta CSP cannot set.
Helm chart and deploy script come with the deploy step (not part of v0.1).

| File | What |
|---|---|
| `Dockerfile` | alpine stage precompresses `dist/` (gzip + brotli), `nginx-unprivileged` serves it on :8080 |
| `nginx/default.conf.template` | CSP with `frame-ancestors`, cache rules, SPA fallback, `/healthz`; envsubst `KOSMO_CONNECT_SRC`, `KOSMO_FRAME_ANCESTORS` |

Headers: `index.html` no-cache; `/assets/*` immutable with br/gzip; no `X-Frame-Options`
(framing via CSP `frame-ancestors`, Element Desktop frames from `vector://vector`);
`connect-src 'self'` because the game needs no network (room traffic is widget-API postMessage).

Local image check (nothing is pushed): stage `ctx/{Dockerfile,nginx/,dist/}`, then
`podman build -t kosmo ctx && podman run --rm -p 18082:8080 kosmo`.
