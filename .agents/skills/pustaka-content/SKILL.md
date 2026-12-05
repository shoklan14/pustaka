---
name: pustaka-content
description: Create and review authored educational content (MDX study notes, try-out questions, worked solutions, and choices) and contract updates in Pustaka for SME Clone.
---

# Pustaka Content Authoring Guide

All authored educational content lives exclusively in `pustaka/packages/corpus/qualifications/`. Never place authored MDX files, compiler code, or `vendor/` tarballs in `smeclone`.

## Corpus Layout

```text
packages/corpus/qualifications/imat/
└── {subject}/standard/
    ├── notes/
    │   ├── _data/
    │   │   ├── index.ts
    │   │   └── en-material.ts
    │   └── {chapter}/{topic}/en.mdx
    └── try-out/
        ├── _data/
        │   ├── index.ts
        │   └── en-material.ts
        └── {set}/{number}/
            ├── question/en.mdx
            ├── answer/en.mdx
            └── choices.ts
```

## Compiler & MDX Rules (ADR 0001 & ADR 0018)

1. **Zero `import` statements**: Do NOT write `import` statements in `.mdx` files. All approved components (`InlineMath`, `BlockMath`, `MathContainer`, `Callout`, `PaywallCallout`, `Mermaid`, `MermaidMdx`, `ReactFlowDiagram`, `Youtube`, `Table*`) are provided automatically by the renderer manifest.
2. **Single static `export const metadata`**: Every document may contain at most one standalone `export const metadata = { ... }` object using static JSON-compatible literals only (no computed keys, spreads, or dynamic expressions).
3. **Zero arbitrary exports or unsafe expressions**: No `export default`, no other named exports, no `eval`, `Function`, `require`, `process`, `globalThis`, `fetch`, prototype escapes, or `dangerouslySetInnerHTML`.
4. **Choices & Material Lists**: Type `choices.ts` with `import type { ExercisesChoices } from "@shoklan/pustaka-contracts/corpus";` and `_data/en-material.ts` with `import type { MaterialList } from "@shoklan/pustaka-contracts/corpus";`.
5. **Headings**: Start at `##` (`h2`) for notes, avoid raw math/symbols in headings, and keep headings descriptive.

## Updating `@shoklan/pustaka-contracts`

If a content change requires new components in `ALLOWED_COMPONENTS` or schema updates:
1. Update `packages/contracts/src/*` using `.js` relative import extensions (`NodeNext` ESM) and keep universal exports (`tree`, `corpus`) free of `node:*` built-ins.
2. Bump `version` in `packages/contracts/package.json`.
3. Run `bun run verify:consumer` to validate compiled `dist/*.js` + `dist/*.d.ts` in an isolated Node ESM + TypeScript consumer.
4. Publish `@shoklan/pustaka-contracts` to npm and create the matching `contracts-v<version>` GitHub Release via `.github/workflows/contracts.yml` (never vendor `.tgz` files into `smeclone`).
5. Update the exact version in `smeclone` (`apps/web/package.json` and `packages/contents/package.json`) and run `bun install` to commit its npm `sha512` integrity in `smeclone/bun.lock`.

## Verification Before Publication

```bash
bun run build
bun run typecheck
bun run test
bun run check
bun run verify:consumer
```
