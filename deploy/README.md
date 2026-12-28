# Deploying Kosmo Kiosk

Target: **https://kosmo-kiosk.widgets.datanauten.de/** (the `widgetUrl` of the cabinet manifest, never change it
once released), deployed like Bunkerfunk and Antastic: a Helm release in namespace `marcade` on the Datanauten
Astra OpenShift cluster (`https://api.astra.dtn10.de:6443`), on-cluster binary Docker build, nginx-unprivileged,
cert-manager edge TLS on the Route (`*.widgets.datanauten.de` → `lb.astra.dtn10.de`).

```bash
oc login --web https://api.astra.dtn10.de:6443   # once, human step
deploy/deploy.sh                                  # npm ci + build, helm, oc start-build, rollout, verify
```

Options: `SKIP_BUILD=1` (reuse `apps/widget/dist`), `SKIP_HELM=1` (only a new image), `NAMESPACE=`, `HOST=`, `RELEASE=`.
Rollback: `oc -n marcade rollout undo deploy/kosmo-kiosk`.

| File | What |
|---|---|
| `Dockerfile` | alpine stage precompresses `dist/` (gzip + brotli), `nginx-unprivileged` serves it on :8080 |
| `nginx/default.conf.template` | CSP, cache rules, SPA fallback, `/healthz`; envsubst `KOSMO_CONNECT_SRC`, `KOSMO_FRAME_ANCESTORS` |
| `helm/kosmo-kiosk/` | BuildConfig + ImageStream + Deployment (ImageChange trigger) + Service + Route |
| `deploy.sh` | the one command (keeps the previous release's hashed assets for 14 days, so open pages keep loading their chunks) |

Headers: `index.html` no-cache; `/assets/*` immutable with br/gzip; no `X-Frame-Options`
(framing via CSP `frame-ancestors … *`, Element Desktop frames from `vector://vector`);
`connect-src 'self'` because the game needs no network (room traffic is widget-API postMessage);
`script-src 'self'` without `'wasm-unsafe-eval'`, because the game ships no WebAssembly.
The e2e server (`e2e/lib/serve.ts`) reads the CSP from the nginx template, so the Playwright specs run with it.

Local image check (nothing is pushed):

```bash
npm run build -w @kosmo/widget
mkdir -p /tmp/kk-ctx && cp -r deploy/Dockerfile deploy/nginx apps/widget/dist /tmp/kk-ctx/
podman build -t localhost/kosmo-kiosk:check /tmp/kk-ctx
podman run --rm -d --name kk-check -p 18082:8080 localhost/kosmo-kiosk:check
curl -sI http://127.0.0.1:18082/ ; curl -s http://127.0.0.1:18082/healthz
podman rm -f kk-check
```
