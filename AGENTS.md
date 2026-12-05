# Pustaka Agent Guide

Pustaka owns all authored MDX content, compilation, cryptographic contracts (`@shoklan14/pustaka-contracts`), and Convex release publication for `smeclone`.

1. **Zero Authored MDX or Compiler in Consumer (`smeclone`)**: All authored `.mdx`, `choices.ts`, and `_data/en-material.ts` files live under `packages/corpus/qualifications/` in this repository. `smeclone` consumes only the published `@shoklan14/pustaka-contracts` npm package and signed Convex artifacts.
2. **Publish-Time `content-tree` Evaluation (ADR 0001 Decision 37)**: MDX is compiled to an ephemeral `function-body` in Node, evaluated once at publish time into a canonical `ContentTreeElement` (`$node: "element"`), and signed without persisting `compiledCode`.
3. **Zero Body Imports & Strict ESTree Policy**: Authored MDX must contain zero `import` statements and at most one standalone `export const metadata = { ... }` literal object.
4. **Domain-Separated Ed25519 Signatures & Reviewed Public Key Registry**: `TRUSTED_CONTENT_KEYS` holds reviewed SPKI public keys only (never private key seeds). Live publication requires an injected `CONTENT_SIGNING_PRIVATE_KEY` verified against `TRUSTED_CONTENT_KEYS` and `CONTENT_PUBLICATION_TOKEN` before any network IO.
5. **3-Slot Recoverable Release Lifecycle (ADR 0002)**: Releases progress through `candidate` -> `active` (retaining `recovery`), blocking new candidates until `accept` retires recovery or `recover` activates it.
6. **Content Authoring Skill**: See `.agents/skills/pustaka-content/SKILL.md`.
