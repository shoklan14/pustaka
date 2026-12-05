# @shoklan14/pustaka-contracts

Runtime schemas, canonical `content-tree` serialization, renderer manifest contracts, corpus types, and domain-separated Ed25519 signature verification shared between **Pustaka** and **SME Clone** (modeled on `@nakafa/aksara-contracts`).

## Consumption Standard

Consumers install the exact `@shoklan14/pustaka-contracts` version from npm and commit its `bun.lock` integrity hash. The package ships compiled ESM (`dist/*.js`) and TypeScript declarations (`dist/*.d.ts`) only, published via `.github/workflows/contracts.yml` with npm provenance and a matching GitHub Release.
