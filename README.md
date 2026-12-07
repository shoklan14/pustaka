# Pustaka

**Pustaka** is the standalone authored educational corpus, `content-tree` compiler, cryptographic contract authority, and Convex publisher for **SME Clone**, modeled on Nakafa's `aksara` architecture (ADR 0001, ADR 0002, ADR 0018, Decision 37).

SME Clone owns product presentation, authentication, billing, try-out state, and React renderer implementations. Pustaka owns the authored multi-qualification corpus, `@shoklan/pustaka-contracts`, strict ESTree/MDX compilation into signed `content-tree` payloads, and recoverable publication. Neither repository keeps a second editable copy of what the other repository owns.

## Workspaces

- `packages/contracts` (`@shoklan/pustaka-contracts`): Canonical `ContentTreeElement` (`$node: "element"`), UTF-8 byte ceilings, domain-separated Ed25519 signature contracts (`nakafa.aksara.content-artifact`, `nakafa.aksara.content-release`), reviewed SPKI public key registry (`TRUSTED_CONTENT_KEYS`), renderer manifest contract, and corpus authoring types. Compiled to `dist/*.js` + `dist/*.d.ts` and published to **npm** with a matching `contracts-v<version>` GitHub Release.
- `packages/compiler` (`@pustaka/compiler`): Strict ADR 0001 ESTree policy linter (zero body imports, zero `new Function`, executable policy enforcement) and publish-time `content-tree` evaluator producing zero-runtime-`eval` JSON trees and line-per-block `plainText`.
- `packages/corpus` (`@pustaka/corpus`): Multi-qualification authored corpus (`qualifications/imat/`, `qualifications/igcse/`, `qualifications/a-level/`) with study notes, try-out questions, worked solutions, and chapter/topic definitions.
- `packages/publisher` (`@pustaka/publisher`): Authenticated Convex staged release uploader, live renderer compatibility verifier, atomic 3-slot activator, forward recovery operator, parity checker, and retention cleanup.
- `apps/cli` (`@pustaka/cli`): Operator CLI (`check`, `release`, `status`, `accept`, `recover`, `abort`, `cleanup`, `parity`, `keygen`, `dev`).
- `apps/service` (`@pustaka/service`): Stateless Bun HTTP compiler/validator microservice (`GET /v1/health`, `POST /v1/compile`) for `smeclone/apps/authoring`. Holds **zero** signing keys or publication tokens.

## Commands

```bash
bun install
bun run build             # Compile @shoklan/pustaka-contracts to dist/*.js and dist/*.d.ts
bun run typecheck         # Zero-error TypeScript check across workspaces, corpus & NodeNext contracts
bun run test              # Vitest contract and compiler security suite
bun run check             # Offline compile, content-tree evaluation, and Ed25519 verification
bun run service           # Start the stateless compiler/validator microservice on :3003
bun run verify:consumer   # Build, audit, pack & verify @shoklan/pustaka-contracts in isolated Node ESM + tsc
bun run keygen            # Generate a fresh Ed25519 key pair for key rotation
bun run release           # Stage, verify, and activate a new release in Convex
bun run status            # Read-only inspection of active, candidate, and recovery slots
bun run accept            # Retire the recovery slot after confirming active release health
bun run recover           # Forward recovery to the retained recovery release
bun run abort             # Abort an unactivated candidate release and delete staged rows
bun run cleanup           # Delete unreachable archived/aborted artifacts
bun run parity            # Compare active development and production releases
```

The compiler service authenticates every `POST /v1/compile` request with `Authorization: Bearer <PUSTAKA_SERVICE_TOKEN>`. Set `PUSTAKA_SERVICE_TOKEN` before starting it; `PORT` (default `3003`) and `HOST` (default `127.0.0.1`) are optional. In a container deployment, set `HOST=0.0.0.0` so `smeclone/apps/authoring` can reach the service.

## Deploying the compiler service to Render

`apps/service` is a stateless Bun HTTP server with no database, no signing keys, and no Convex or GitHub credentials. It ships as a Docker web service from the root `Dockerfile` (build context = monorepo root, because it imports the `@pustaka/compiler` and `@shoklan/pustaka-contracts` workspaces), described by the `render.yaml` Blueprint.

1. In the Render Dashboard, click **New -> Blueprint** and select this repository (alternatively **New -> Web Service -> Docker**, Dockerfile path `./Dockerfile`, root directory `.`). Render reads `render.yaml`: service `pustaka-service`, plan `starter`, health check `/v1/health`, and `HOST=0.0.0.0`.
2. Set the only secret, `PUSTAKA_SERVICE_TOKEN`, in the dashboard when prompted (it is declared with `sync: false`, so it is never committed). Generate a value locally with:
   ```bash
   openssl rand -hex 32
   ```
3. Click **Deploy**. The image runs `bun --conditions=pustaka-source apps/service/src/server.ts` as the non-root `bun` user; Render injects `PORT` (default `10000`) and requires no other configuration. The Docker build runs `bun install --frozen-lockfile --production`; dev dependencies are not needed at runtime.
4. Verify the deployment (Render gives a `https://<service>.onrender.com` URL):
   ```bash
   curl -sS https://pustaka-service.onrender.com/v1/health
   # {"status":"ok","compilerVersion":"...","rendererManifestHash":"...",...}
   ```
5. Verify an authenticated compile with the minimal payload used by `apps/service/src/__tests__/service.test.ts`:
   ```bash
   curl -sS -X POST https://pustaka-service.onrender.com/v1/compile \
     -H "Authorization: Bearer $PUSTAKA_SERVICE_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"contentKey":"igcse/biology/cie/notes/cells/membranes","locale":"en","rendererDomain":"materials","rawMdx":"## Phospholipid Bilayer\n\nWater <InlineMath math=\"H_2O\" /> moves."}'
   # HTTP 200: {"ok":true,"sourceHash":"...","contentTree":{...},"diagnostics":[]}
   ```
6. Verify fail-closed auth by sending the same request without the token; it must return HTTP 401:
   ```bash
   curl -sS -i -X POST https://pustaka-service.onrender.com/v1/compile \
     -H "Content-Type: application/json" \
     -d '{"contentKey":"igcse/biology/cie/notes/cells/membranes","locale":"en","rendererDomain":"materials","rawMdx":"## Hello"}'
   # HTTP/1.1 401 ... {"ok":false,"diagnostics":[{"code":"UNAUTHORIZED",...}]}
   ```

Use plan `starter` or higher: Render's free plan sleeps after inactivity, and the cold start of the first request exceeds the 10s compile timeout enforced by `smeclone/apps/authoring` (`DEFAULT_COMPILE_TIMEOUT_MS = 10_000`).

Finally, wire the consumer: in the `smeclone` authoring Vercel project, set `PUSTAKA_SERVICE_URL=https://<service>.onrender.com` (no trailing slash; add it to production and preview environments) and `PUSTAKA_SERVICE_TOKEN` to the same secret, then redeploy. Never expose the token as `NEXT_PUBLIC_*`.

Local container check (Docker required):

```bash
docker build -t pustaka-service .
docker run --rm -e PUSTAKA_SERVICE_TOKEN=test -e PORT=10000 -p 10000:10000 pustaka-service
curl -sS http://127.0.0.1:10000/v1/health
```

## Publishing `@shoklan/pustaka-contracts`

1. Bump `version` in `packages/contracts/package.json` and run `bun run typecheck && bun run test && bun run check && bun run verify:consumer`.
2. Push to `main` and trigger **Actions -> Release contracts -> Run workflow** (`.github/workflows/contracts.yml`), which attests the archive, publishes to npm with provenance, and creates the `contracts-v<version>` GitHub Release.
3. Update the exact `@shoklan/pustaka-contracts` version in `smeclone` (`apps/web/package.json` and `packages/contents/package.json`) and run `bun install` so `smeclone/bun.lock` pins the exact npm `sha512` integrity.
