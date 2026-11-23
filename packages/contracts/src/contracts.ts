import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  type ContentTreeChild,
  type ContentTreeElement,
  type ContentTreeElementName,
  type ContentTreeIntrinsicTag,
  type ContentTreeProps,
  type ContentTreeValue,
  CONTENT_TREE_INTRINSIC_TAGS,
  ContentTreeChildZodSchema,
  ContentTreeElementNameZodSchema,
  ContentTreeElementSchema,
  ContentTreeElementZodSchema,
  ContentTreePropsZodSchema,
  ContentTreeSchema,
  ContentTreeValueZodSchema,
  ContentTreeZodSchema,
  canonicalizeContentTree,
  contentTreeComponentNames,
  ELEMENT_KEY,
  FRAGMENT_NAME,
  isComponentElementName,
  isContentTreeElement,
  isContentTreeIntrinsicTag,
  isValidContentTreeElementName,
} from "./tree";

export {
  type ContentTreeChild,
  type ContentTreeElement,
  type ContentTreeElementName,
  type ContentTreeIntrinsicTag,
  type ContentTreeProps,
  type ContentTreeValue,
  CONTENT_TREE_INTRINSIC_TAGS,
  ContentTreeChildZodSchema,
  ContentTreeElementNameZodSchema,
  ContentTreeElementSchema,
  ContentTreeElementZodSchema,
  ContentTreePropsZodSchema,
  ContentTreeSchema,
  ContentTreeValueZodSchema,
  ContentTreeZodSchema,
  canonicalizeContentTree,
  contentTreeComponentNames,
  ELEMENT_KEY,
  FRAGMENT_NAME,
  isComponentElementName,
  isContentTreeElement,
  isContentTreeIntrinsicTag,
  isValidContentTreeElementName,
};

/** Compiler protocol version matching Aksara content-tree generation (ADR 0001 Decision 37). */
export const AKSARA_COMPILER_VERSION = "0.2.0" as const;

/** Official MDX compiler version used to produce function-body artifacts. */
export const MDX_COMPILER_VERSION = "3.1.1" as const;

/** Evidence-led UTF-8 byte ceilings matching @nakafa/aksara-contracts/limits. */
export const MAX_RAW_MDX_BYTES = 131_072; // 128 KiB
export const MAX_CONTENT_TREE_BYTES = 393_216; // 384 KiB
export const MAX_PLAIN_TEXT_BYTES = 131_072; // 128 KiB
export const MAX_CANONICAL_PAYLOAD_BYTES = 458_752; // 448 KiB
export const MAX_SIGNED_ARTIFACT_BYTES = 491_520; // 480 KiB

export const LocaleSchema = z.enum(["en"]);
export type Locale = z.infer<typeof LocaleSchema>;

export const ContentKeySchema = z.string().min(5).max(250);
export type ContentKey = z.infer<typeof ContentKeySchema>;

export const ReleaseIdSchema = z.string().regex(/^rel_[a-zA-Z0-9_-]{16,32}$/);
export type ReleaseId = z.infer<typeof ReleaseIdSchema>;

export const Sha256HashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export type Sha256Hash = z.infer<typeof Sha256HashSchema>;

export const RendererDomainSchema = z.enum(["materials", "exercises"]);
export type RendererDomain = z.infer<typeof RendererDomainSchema>;

export const ArtifactFormatSchema = z.literal("content-tree");
export type ArtifactFormat = z.infer<typeof ArtifactFormatSchema>;

/**
 * Signed artifact payload contract (Aksara content-tree standard, ADR 0001 Decision 37).
 * Holds the publish-time evaluated `contentTree` data fragment that the web renderer
 * draws with its component map without executing code at runtime.
 */
export const ArtifactPayloadSchema = z.object({
  contentKey: ContentKeySchema,
  locale: LocaleSchema,
  compiledCode: z.string(),
  contentTree: ContentTreeZodSchema.optional(),
  format: ArtifactFormatSchema.optional(),
  plainText: z.string().optional(),
  rawMdx: z.string().optional(),
  sourceHash: Sha256HashSchema.optional(),
  compilerVersion: z.string().optional(),
  mdxCompilerVersion: z.string().optional(),
  compilerConfigHash: Sha256HashSchema.optional(),
  artifactHash: Sha256HashSchema,
  rendererDomain: RendererDomainSchema,
  requiredComponents: z.array(z.string()),
  compiledAt: z.number(),
});
export type ArtifactPayload = z.infer<typeof ArtifactPayloadSchema>;

export const SignedArtifactSchema = z.object({
  payload: ArtifactPayloadSchema,
  signature: z.string(), // Base64-encoded Ed25519 signature
  keyId: z.string(), // Identifier for key rotation
  artifactHash: Sha256HashSchema.optional(),
});
export type SignedArtifact = z.infer<typeof SignedArtifactSchema>;

export const ContentHeadingSchema = z.object({
  depth: z.number().int().min(1).max(6),
  text: z.string(),
  slug: z.string(),
});
export type ContentHeading = z.infer<typeof ContentHeadingSchema>;

export const ExerciseChoiceSchema = z.object({
  optionKey: z.string(), // "A", "B", "C", "D", "E"
  label: z.string(),
  isCorrect: z.boolean(),
  order: z.number(),
});
export type ExerciseChoice = z.infer<typeof ExerciseChoiceSchema>;

export const CatalogItemKindSchema = z.enum([
  "notes",
  "notes-group",
  "topic-group",
  "exercise-group",
  "single-exercise",
  "exercise-list",
]);
export type CatalogItemKind = z.infer<typeof CatalogItemKindSchema>;

export const CatalogItemModeSchema = z.enum(["notes", "try-out"]);
export type CatalogItemMode = z.infer<typeof CatalogItemModeSchema>;

/** Denormalized catalog row for instant, zero-computation runtime reads */
export const CatalogItemSchema = z.object({
  contentKey: ContentKeySchema,
  publicPath: z.string(),
  locale: LocaleSchema,
  kind: CatalogItemKindSchema,
  curriculum: z.string(),
  subject: z.string(),
  examBoard: z.string(),
  mode: CatalogItemModeSchema,
  title: z.string(),
  description: z.string().optional(),
  chapterTitle: z.string().optional(),
  headings: z.array(ContentHeadingSchema),
  artifactHash: Sha256HashSchema,
  choices: z.array(ExerciseChoiceSchema).optional(),
  questionCount: z.number().int().nonnegative().optional(),
  order: z.number(),
  parentPath: z.string().optional(),
});
export type CatalogItem = z.infer<typeof CatalogItemSchema>;

export const ReleaseStatusSchema = z.union([
  z.literal("staged"),
  z.literal("verifying"),
  z.literal("verified"),
  z.literal("active"),
  z.literal("rolled_back"),
  z.literal("archived"),
  z.literal("aborting"),
  z.literal("aborted"),
]);
export type ReleaseStatus = z.infer<typeof ReleaseStatusSchema>;

export const ReleaseManifestSchema = z.object({
  releaseId: ReleaseIdSchema,
  manifestHash: Sha256HashSchema,
  baseReleaseId: ReleaseIdSchema.nullable(),
  status: ReleaseStatusSchema.default("staged"),
  sequence: z.number().int().nonnegative(),
  itemCount: z.number().int().nonnegative(),
  locales: z.array(LocaleSchema).min(1),
  rendererManifestHash: Sha256HashSchema,
  createdAt: z.number(),
  verifiedAt: z.number().optional(),
  activatedAt: z.number().optional(),
});
export type ReleaseManifest = z.infer<typeof ReleaseManifestSchema>;

export const SignedContentReleaseSchema = z.object({
  keyId: z.string(),
  manifest: ReleaseManifestSchema,
  manifestHash: Sha256HashSchema,
  signature: z.string(),
});
export type SignedContentRelease = z.infer<typeof SignedContentReleaseSchema>;

export const ContentHeadSlotSchema = z.literal("live");
export type ContentHeadSlot = z.infer<typeof ContentHeadSlotSchema>;

export const ContentHeadSchema = z.object({
  slot: ContentHeadSlotSchema,
  activeReleaseId: ReleaseIdSchema,
  previousReleaseId: ReleaseIdSchema.nullable(),
  candidateReleaseId: ReleaseIdSchema.nullable().optional(),
  recoveryReleaseId: ReleaseIdSchema.nullable().optional(),
  sequence: z.number().int().nonnegative(),
  updatedAt: z.number(),
});
export type ContentHead = z.infer<typeof ContentHeadSchema>;

/**
 * Generates a valid Release ID adhering to ReleaseIdSchema (`rel_[a-zA-Z0-9_-]{16,32}`)
 */
export function generateReleaseId(): string {
  const rand = randomBytes(18).toString("base64url");
  return `rel_${rand}`;
}

export const ContentCacheScopeSchema = z.enum([
  "all",
  "material",
  "notes",
  "try-out",
]);
export type ContentCacheScope = z.infer<typeof ContentCacheScopeSchema>;

export const ContentCacheRequestSchema = z.object({
  scope: ContentCacheScopeSchema,
  releaseId: ReleaseIdSchema,
});
export type ContentCacheRequest = z.infer<typeof ContentCacheRequestSchema>;

export const ContentCacheReceiptSchema = z.object({
  scope: ContentCacheScopeSchema,
  releaseId: ReleaseIdSchema,
  revalidated: z.literal(true),
});
export type ContentCacheReceipt = z.infer<typeof ContentCacheReceiptSchema>;
