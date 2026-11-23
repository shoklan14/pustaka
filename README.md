# Pustaka

**Pustaka** (Sanskrit/Indonesian: *"book, manuscript, corpus"*) is the standalone authored educational corpus, `content-tree` compiler, cryptographic release contract authority, and Convex publisher for **SME Clone** (`smeclone`), modeled on Nakafa's `aksara` architecture.

## Architecture

- **`packages/contracts`**: Canonical `ContentTreeElement` (`$node: "element"`) schema, byte ceilings, domain-separated Ed25519 signature contracts (`nakafa.aksara.content-artifact`, `nakafa.aksara.content-release`), and 3-slot recoverable release state (`active`, `candidate`, `recovery`).
- **`packages/compiler`**: Strict AST policy linter, MDX compiler, and publish-time `content-tree` evaluator (`evaluateContentTree` / `serializeContentTree`) producing zero-runtime-`eval` JSON element trees and line-per-block `plainText`.
- **`packages/corpus`**: All 520+ authored IMAT study notes, try-out questions, worked solutions, and chapter/topic hierarchy definitions (`qualifications/imat/`).
- **`packages/publisher`**: Convex staged release uploader, cryptographic proof verifier, atomic pointer activator, forward recovery operator, and Next.js cache invalidator.
- **`apps/cli`**: Operator CLI (`release`, `status`, `recover`, `accept`, `abort`, `check`, `cleanup`, `parity`, `dev`).

## Commands

```bash
bun install
bun run check          # Offline compile, content-tree evaluation, and Ed25519 verification
bun run release        # Stage, verify, and activate a new release in Convex
bun run status         # Inspect active, candidate, and recovery release slots
bun run accept         # Retire the recovery slot after confirming active release health
bun run recover        # Instant sub-second forward recovery to the retained inverse release
bun run abort          # Abort an unactivated candidate release
```
