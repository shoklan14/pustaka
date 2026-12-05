import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Canonical renderer domains owned by the consumer web application.
 * Every renderer manifest binds the complete canonical domain set.
 */
export const RendererDomainSchema = z.enum(["materials", "exercises"]);
export type RendererDomain = z.infer<typeof RendererDomainSchema>;

/**
 * Whitelist of approved design-system components permitted in authored MDX.
 * Reference: Nakafa ADR 0018 (Canonical component names, single current set, no versions).
 */
export const ALLOWED_COMPONENTS = [
  "Anchor",
  "BlockMath",
  "Callout",
  "Definition",
  "Figure",
  "Heading",
  "InlineMath",
  "LearningObjectives",
  "MathContainer",
  "Mermaid",
  "MermaidMdx",
  "Paragraph",
  "PaywallCallout",
  "PracticeQuestion",
  "PracticeQuestionExplanation",
  "PracticeQuestionPrompt",
  "ReactFlowDiagram",
  "Table",
  "TableBody",
  "TableCell",
  "TableHead",
  "TableHeader",
  "TableRow",
  "WorkedExample",
  "WorkedExampleAnswer",
  "WorkedExampleProblem",
  "WorkedExampleStep",
  "WorkedExampleSteps",
  "Youtube",
] as const;

export type AllowedComponent = (typeof ALLOWED_COMPONENTS)[number];

const ALLOWED_COMPONENTS_SET = new Set<string>(ALLOWED_COMPONENTS);

/** Checks whether a component name is within the approved renderer manifest. */
export function isComponentAllowed(name: string): name is AllowedComponent {
  return ALLOWED_COMPONENTS_SET.has(name);
}

/**
 * Computes a deterministic SHA-256 hash of the allowed renderer components.
 * Sorts components in Unicode code-unit order so output is invariant to insertion order.
 */
export function computeRendererManifestHash(
  components: readonly string[]
): string {
  const sorted = [...new Set(components)].sort();
  return createHash("sha256").update(JSON.stringify(sorted), "utf8").digest("hex");
}

/**
 * Canonical renderer manifest envelope (ADR 0018: no version field).
 */
export const RendererManifestSchema = z
  .object({
    components: z.array(z.string().min(1)).min(1),
    domains: z.array(RendererDomainSchema).min(1),
    manifestHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export type RendererManifest = z.infer<typeof RendererManifestSchema>;

/** Builds the canonical renderer manifest for a component list. */
export function createRendererManifest(
  components: readonly string[] = ALLOWED_COMPONENTS,
  domains: readonly RendererDomain[] = ["materials", "exercises"]
): RendererManifest {
  const sortedComponents = [...new Set(components)].sort();
  const sortedDomains = [...new Set(domains)].sort() as RendererDomain[];
  return {
    components: sortedComponents,
    domains: sortedDomains,
    manifestHash: computeRendererManifestHash(sortedComponents),
  };
}

/** Error raised when an artifact requires a component absent from the live renderer manifest. */
export class RendererCompatibilityError extends Error {
  constructor(
    public readonly missingComponents: string[],
    public readonly contentKey?: string
  ) {
    super(
      `Renderer compatibility mismatch${contentKey ? ` for '${contentKey}'` : ""}: ` +
        `Artifact requires unsupported components: [${missingComponents.join(", ")}]. ` +
        `Web renderer manifest does not support these components.`
    );
    this.name = "RendererCompatibilityError";
  }
}

/**
 * Verifies that every component required by an artifact is supported by the
 * given renderer component whitelist (defaults to canonical ALLOWED_COMPONENTS).
 */
export function assertRendererCompatibility(
  requiredComponents: readonly string[],
  contentKey?: string,
  supportedComponents: readonly string[] = ALLOWED_COMPONENTS
): void {
  const supported =
    supportedComponents === ALLOWED_COMPONENTS
      ? ALLOWED_COMPONENTS_SET
      : new Set(supportedComponents);

  const unsupported = requiredComponents.filter((name) => !supported.has(name));
  if (unsupported.length > 0) {
    throw new RendererCompatibilityError(unsupported, contentKey);
  }
}

/**
 * Proves directional compatibility (ADR 0002): the live renderer must support
 * every domain and every component declared by a frozen manifest.
 */
export function isRendererSuperset(
  live: RendererManifest,
  frozen: RendererManifest
): boolean {
  const liveDomains = new Set<string>(live.domains);
  const liveComponents = new Set<string>(live.components);
  return (
    frozen.domains.every((domain) => liveDomains.has(domain)) &&
    frozen.components.every((component) => liveComponents.has(component))
  );
}
