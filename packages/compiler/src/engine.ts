import { createHash } from "node:crypto";
import { compile } from "@mdx-js/mdx";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import {
  AKSARA_COMPILER_VERSION,
  type ArtifactPayload,
  ArtifactPayloadSchema,
  type ContentHeading,
  type ContentTreeElement,
  canonicalizeContentTree,
  contentTreeComponentNames,
  type Locale,
  MAX_CANONICAL_PAYLOAD_BYTES,
  MAX_CONTENT_TREE_BYTES,
  MAX_PLAIN_TEXT_BYTES,
  MAX_RAW_MDX_BYTES,
  MDX_COMPILER_VERSION,
  type RendererDomain,
} from "../../contracts/src/contracts";
import {
  canonicalizeArtifactPayload,
  computeArtifactHash,
  computeSourceHash,
} from "../../contracts/src/crypto";
import {
  ALLOWED_COMPONENTS,
  computeRendererManifestHash,
  createPolicyPlugin,
  extractAndStripMetadata,
  nodeToText,
  type PolicyExtractionResult,
  validateNoForbiddenExports,
  walkAst,
} from "./policy";
import { evaluateContentTree } from "./tree/evaluate";

export class ContentByteLimitExceededError extends Error {
  constructor(
    public readonly contentKey: string,
    public readonly field:
      | "rawMdx"
      | "contentTree"
      | "plainText"
      | "canonicalPayload",
    public readonly actualBytes: number,
    public readonly maxBytes: number
  ) {
    super(
      `ContentByteLimitExceededError: '${field}' for '${contentKey}' is ${actualBytes} bytes, exceeding ceiling of ${maxBytes} bytes.`
    );
    this.name = "ContentByteLimitExceededError";
  }
}

function enforceByteLimit(
  contentKey: string,
  field: "rawMdx" | "contentTree" | "plainText" | "canonicalPayload",
  value: string,
  maxBytes: number
): void {
  const actualBytes = Buffer.byteLength(value, "utf8");
  if (actualBytes > maxBytes) {
    throw new ContentByteLimitExceededError(
      contentKey,
      field,
      actualBytes,
      maxBytes
    );
  }
}

const TEXT_BLOCKS = new Set(["heading", "paragraph", "tableCell"]);

function extractPlainTextPlugin(setPlainText: (text: string) => void) {
  return () => (tree: unknown) => {
    const lines: string[] = [];
    walkAst(tree, (node: { type?: string; children?: unknown[] }) => {
      if (!node || typeof node !== "object") return;
      if (node.type && TEXT_BLOCKS.has(node.type)) {
        const text = nodeToText(node).trim();
        if (text.length > 0) {
          lines.push(text);
        }
        return true;
      }
      return undefined;
    });
    setPlainText(lines.join("\n"));
  };
}

export function computeCompilerConfigHash(
  rendererDomain: RendererDomain,
  allowedComponents: readonly string[] = ALLOWED_COMPONENTS
): string {
  const rendererHash = computeRendererManifestHash(allowedComponents);
  const configTuple = JSON.stringify({
    compilerVersion: AKSARA_COMPILER_VERSION,
    development: false,
    format: "mdx",
    mdxCompilerVersion: MDX_COMPILER_VERSION,
    outputFormat: "function-body",
    plainText: "line-per-block",
    remarkGfm: true,
    remarkMath: true,
    rendererDomain,
    rendererHash,
  });
  return createHash("sha256").update(configTuple, "utf8").digest("hex");
}

export interface CompileMdxOptions {
  content: string;
  contentKey: string;
  locale: Locale;
  rendererDomain?: RendererDomain;
  filePath?: string;
  compiledAt?: number;
}

export interface CompiledContentResult {
  compiledCode: string;
  contentTree: ContentTreeElement;
  plainText: string;
  sourceHash: string;
  compilerConfigHash: string;
  artifactHash: string;
  headings: ContentHeading[];
  metadata: Record<string, unknown>;
  requiredComponents: string[];
  artifactPayload: ArtifactPayload;
}

/**
 * Compiles authored MDX under strict Aksara AST compiler policy and evaluates the
 * emitted function body once at publish time into a signed `content-tree` data
 * structure (ADR 0001 Decision 37 & ADR 0018).
 *
 * Enforces:
 * 1. UTF-8 byte ceilings on rawMdx, contentTree, plainText, and canonicalPayload
 * 2. AST-based metadata extraction & stripping (safe, no arbitrary code execution)
 * 3. AST-based forbidden import rejection (only @repo/design-system permitted)
 * 4. Removal of import statements and disallowance of arbitrary exports
 * 5. Component whitelist validation against ALLOWED_COMPONENTS
 * 6. Publish-time evaluation into ContentTreeElement (`$node: "element"`)
 * 7. Markdown heading and line-per-block plainText extraction
 * 8. Deterministic SHA-256 content-addressed artifact hashing
 */
export async function compileMdxContent(
  options: CompileMdxOptions
): Promise<CompiledContentResult> {
  const {
    content,
    contentKey,
    locale,
    rendererDomain = "materials",
    filePath,
    compiledAt = Date.now(),
  } = options;

  enforceByteLimit(contentKey, "rawMdx", content, MAX_RAW_MDX_BYTES);

  const policyResult: PolicyExtractionResult = {
    metadata: {},
    importedComponents: [],
    usedComponents: [],
    headings: [],
  };

  // Pre-validate exports to catch syntax like `export const foo = ...` before compiler
  validateNoForbiddenExports(content, filePath);

  let plainText = "";
  const policyPlugin = createPolicyPlugin(policyResult, filePath);
  const plainTextPlugin = extractPlainTextPlugin((text) => {
    plainText = text;
  });

  // Compile to function body using @mdx-js/mdx with remark plugins
  const compiled = await compile(content, {
    outputFormat: "function-body",
    remarkPlugins: [remarkGfm, remarkMath, policyPlugin, plainTextPlugin],
  });
  const compiledCode = String(compiled);

  // Fallback: If metadata was not declared via ESM, check for inline metadata
  let metadata = policyResult.metadata;
  if (Object.keys(metadata).length === 0) {
    const extracted = extractAndStripMetadata(content, filePath);
    if (Object.keys(extracted.metadata).length > 0) {
      metadata = extracted.metadata;
    }
  }

  // Evaluate the compiled function body once at publish time into a ContentTreeElement
  const contentTree = evaluateContentTree({
    compiledCode,
    componentNames: ALLOWED_COMPONENTS,
    contentKey,
    sourcePath: filePath,
  });

  const canonicalTreeText = canonicalizeContentTree(contentTree);
  enforceByteLimit(
    contentKey,
    "contentTree",
    canonicalTreeText,
    MAX_CONTENT_TREE_BYTES
  );
  enforceByteLimit(contentKey, "plainText", plainText, MAX_PLAIN_TEXT_BYTES);

  const treeComponents = contentTreeComponentNames(contentTree);

  // Merge unique required components in alphabetical order
  const requiredComponents = Array.from(
    new Set([
      ...policyResult.importedComponents,
      ...policyResult.usedComponents,
      ...treeComponents,
    ])
  ).sort();

  const sourceHash = computeSourceHash(content);
  const compilerConfigHash = computeCompilerConfigHash(
    rendererDomain,
    ALLOWED_COMPONENTS
  );

  // Compute deterministic SHA-256 hash of compiled artifact
  const artifactHash = computeArtifactHash(compiledCode, contentTree);

  // Assemble and validate ArtifactPayload against Zod contract
  const payloadData: ArtifactPayload = {
    contentKey,
    locale,
    compiledCode,
    contentTree,
    format: "content-tree",
    plainText,
    rawMdx: content,
    sourceHash,
    compilerVersion: AKSARA_COMPILER_VERSION,
    mdxCompilerVersion: MDX_COMPILER_VERSION,
    compilerConfigHash,
    artifactHash,
    rendererDomain,
    requiredComponents,
    compiledAt,
  };

  const artifactPayload = ArtifactPayloadSchema.parse(payloadData);
  enforceByteLimit(
    contentKey,
    "canonicalPayload",
    canonicalizeArtifactPayload(artifactPayload),
    MAX_CANONICAL_PAYLOAD_BYTES
  );

  return {
    compiledCode,
    contentTree,
    plainText,
    sourceHash,
    compilerConfigHash,
    artifactHash,
    headings: policyResult.headings,
    metadata,
    requiredComponents,
    artifactPayload,
  };
}
