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

## Publishing `@shoklan/pustaka-contracts`

1. Bump `version` in `packages/contracts/package.json` and run `bun run typecheck && bun run test && bun run check && bun run verify:consumer`.
2. Push to `main` and trigger **Actions -> Release contracts -> Run workflow** (`.github/workflows/contracts.yml`), which attests the archive, publishes to npm with provenance, and creates the `contracts-v<version>` GitHub Release.
3. Update the exact `@shoklan/pustaka-contracts` version in `smeclone` (`apps/web/package.json` and `packages/contents/package.json`) and run `bun install` so `smeclone/bun.lock` pins the exact npm `sha512` integrity.
