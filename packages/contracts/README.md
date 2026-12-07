# @shoklan/pustaka-contracts

Runtime schemas, canonical `content-tree` serialization, renderer manifest contracts, corpus types, and domain-separated Ed25519 signature verification shared between **Pustaka** and **SME Clone** (modeled on `@nakafa/aksara-contracts`).

## Consumption Standard

Consumers install the exact `@shoklan/pustaka-contracts` version from npm and commit its `bun.lock` integrity hash. The package ships compiled ESM (`dist/*.js`) and TypeScript declarations (`dist/*.d.ts`) only, published via `.github/workflows/contracts.yml` with npm provenance and a matching GitHub Release.

## Signing Key Rotation

`TRUSTED_CONTENT_KEYS` is the sole trust anchor for signed artifacts. A rotation replaces the reviewed SPKI PEM for `ACTIVE_SIGNING_KEY_ID` here and the operator's `CONTENT_SIGNING_PRIVATE_KEY` together, then republishes the full corpus:

1. Generate a pair with `bun run keygen`, keep the PKCS#8 PEM in the operator secret store only.
2. Replace `publicKeyPem` in `packages/contracts/src/crypto.ts`, bump this package version, and publish it.
3. Update every consumer to the new exact version before releasing content.
4. Run `bun run check`, then `bun run release` so every artifact is re-signed with the rotated key.

Artifacts signed with a superseded key (or the legacy pre-`content-tree` payload containing `compiledCode`) are rejected by `verifySignedArtifact` and must be replaced by a new release.

