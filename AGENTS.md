# Pustaka — Agent Instructions

Pustaka owns all authored MDX content, compilation, cryptographic signing, and Convex release publication for `smeclone`.

1. **Zero Authored MDX in Consumer (`smeclone`)**: All authored `.mdx` and `choices.ts` files live under `packages/corpus/qualifications/` in this repository.
2. **Publish-Time `content-tree` Evaluation**: MDX is compiled to `function-body` and evaluated once at publish time into a canonical `ContentTreeElement` (`$node: "element"`). The consumer web application renders `contentTree` directly into React elements without `@mdx-js/mdx` `run()` or `new Function()`.
3. **Domain-Separated Ed25519 Signatures**: Every artifact and release manifest is signed with domain separation (`nakafa.aksara.content-artifact`, `nakafa.aksara.content-release`) and verified before staging and before rendering.
4. **3-Slot Recoverable Release Lifecycle**: Releases progress through `candidate` -> `active` (retaining `recovery`), with explicit `accept`, `recover`, and `abort` operator commands.
