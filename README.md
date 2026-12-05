# Pustaka

**Pustaka** is the standalone authored educational corpus, `content-tree` compiler, cryptographic contract authority, and Convex publisher for **SME Clone**, modeled on Nakafa's `aksara` architecture (ADR 0001, ADR 0002, ADR 0018, Decision 37).

SME Clone owns product presentation, authentication, billing, try-out state, and React renderer implementations. Pustaka owns the authored IMAT corpus, `@shoklan14/pustaka-contracts`, strict ESTree/MDX compilation into signed `content-tree` payloads, and recoverable publication. Neither repository keeps a second editable copy of what the other repository owns.

## Workspaces

- `packages/contracts` (`@shoklan14/pustaka-contracts`): Canonical `ContentTreeElement` (`$node: "element"`), UTF-8 byte ceilings, domain-separated Ed25519 signature contracts (`nakafa.aksara.content-artifact`, `nakafa.aksara.content-release`), reviewed SPKI public key registry (`TRUSTED_CONTENT_KEYS`), renderer manifest contract, and corpus authoring types.
- `packages/compiler` (`@pustaka/compiler`): Strict ADR 0001 ESTree policy linter (zero body imports, zero `new Function`, executable policy enforcement) and publish-time `content-tree` evaluator producing zero-runtime-`eval` JSON trees and line-per-block `plainText`.
- `packages/corpus` (`@pustaka/corpus`): Authored IMAT study notes, try-out questions, worked solutions, and chapter/topic definitions (`qualifications/imat/`).
- `packages/publisher` (`@pustaka/publisher`): Authenticated Convex staged release uploader, live renderer compatibility verifier, atomic 3-slot activator, forward recovery operator, parity checker, and retention cleanup.
- `apps/cli` (`@pustaka/cli`): Operator CLI (`check`, `release`, `status`, `accept`, `recover`, `abort`, `cleanup`, `parity`, `keygen`, `dev`).

## Commands

```bash
bun install
bun run typecheck         # Zero-error TypeScript check across workspaces & corpus
bun run test              # Vitest contract and compiler security suite
bun run check             # Offline compile, content-tree evaluation, and Ed25519 verification
bun run verify:consumer   # Pack @shoklan14/pustaka-contracts and verify in an isolated consumer
bun run keygen            # Generate a fresh Ed25519 key pair for key rotation
bun run release           # Stage, verify, and activate a new release in Convex
bun run status            # Read-only inspection of active, candidate, and recovery slots
bun run accept            # Retire the recovery slot after confirming active release health
bun run recover           # Forward recovery to the retained recovery release
bun run abort             # Abort an unactivated candidate release and delete staged rows
bun run cleanup           # Delete unreachable archived/aborted artifacts
bun run parity            # Compare active development and production releases
```
