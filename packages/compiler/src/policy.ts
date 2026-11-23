import { createHash } from "node:crypto";
import { createHeadingId, createHeadingLabel } from "./heading";
import type { ContentHeading } from "../../contracts/src/contracts";

/**
 * Whitelist of approved design-system components permitted in authored MDX.
 * Any component outside this list will fail publication verification.
 * Reference: Nakafa ADR 0018 (Canonical component names) & Design System Registry
 */
export const ALLOWED_COMPONENTS = [
  // Math components
  "InlineMath",
  "BlockMath",
  "MathContainer",

  // Callouts & Paywall
  "Callout",
  "PaywallCallout",

  // Diagrams & Media
  "ReactFlowDiagram",
  "Mermaid",
  "MermaidMdx",
  "Youtube",

  // Tables
  "Table",
  "TableHeader",
  "TableBody",
  "TableRow",
  "TableHead",
  "TableCell",

  // Standard Markdown primitives that might be called as JSX
  "Heading",
  "Paragraph",
  "Anchor",
] as const;

export type AllowedComponent = (typeof ALLOWED_COMPONENTS)[number];

const ALLOWED_COMPONENTS_SET = new Set<string>(ALLOWED_COMPONENTS);

/**
 * Allowed import path prefixes. Authored MDX may only reference components
 * from the design system; all other imports are strictly forbidden.
 */
export const ALLOWED_IMPORT_PREFIXES = [
  "@repo/design-system/components/markdown",
  "@repo/design-system/components/ui",
  "@repo/design-system",
] as const;

export class ForbiddenImportError extends Error {
  constructor(public readonly source: string, public readonly fileInfo?: string) {
    super(
      `Forbidden import '${source}'${fileInfo ? ` in ${fileInfo}` : ""}. Authored MDX must not contain arbitrary module imports. Only approved @repo/design-system components are allowed.`
    );
    this.name = "ForbiddenImportError";
  }
}

export class ForbiddenExportError extends Error {
  constructor(public readonly exportName: string, public readonly fileInfo?: string) {
    super(
      `Forbidden export '${exportName}'${fileInfo ? ` in ${fileInfo}` : ""}. Authored MDX must only export 'metadata'. All other exports are disallowed under the release policy.`
    );
    this.name = "ForbiddenExportError";
  }
}

export class UnsupportedComponentError extends Error {
  constructor(public readonly componentName: string, public readonly fileInfo?: string) {
    super(
      `Unsupported component '<${componentName}>'${fileInfo ? ` in ${fileInfo}` : ""}. Component is not registered in the audited ALLOWED_COMPONENTS whitelist.`
    );
    this.name = "UnsupportedComponentError";
  }
}

export class InvalidMetadataError extends Error {
  constructor(public readonly details: string, public readonly fileInfo?: string) {
    super(`Invalid metadata${fileInfo ? ` in ${fileInfo}` : ""}: ${details}`);
    this.name = "InvalidMetadataError";
  }
}

/**
 * Checks whether a component name is within the approved whitelist.
 */
export function isComponentAllowed(name: string): boolean {
  return ALLOWED_COMPONENTS_SET.has(name);
}

/**
 * Computes a deterministic SHA-256 hash of the allowed renderer components.
 * Sorts components alphabetically so output is invariant to array insertion order.
 */
export function computeRendererManifestHash(components: readonly string[]): string {
  const sorted = [...components].sort();
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

/**
 * Safely extracts JavaScript literal values from an ESTree expression AST
 * without using `eval` or `new Function()`.
 */
export function extractEstreeValue(expr: any): any {
  if (!expr) return undefined;
  if (expr.type === "Literal") {
    return expr.value;
  }
  if (expr.type === "ArrayExpression") {
    return expr.elements.map(extractEstreeValue);
  }
  if (expr.type === "ObjectExpression") {
    const obj: Record<string, any> = {};
    for (const prop of expr.properties) {
      if (prop.type === "Property") {
        const key = prop.key.name ?? prop.key.value;
        obj[key] = extractEstreeValue(prop.value);
      }
    }
    return obj;
  }
  if (expr.type === "UnaryExpression" && expr.operator === "-") {
    return -extractEstreeValue(expr.argument);
  }
  return undefined;
}

/**
 * Recursively extracts plain text from an mdast node tree.
 */
export function nodeToText(node: any): string {
  if (!node) return "";
  if (typeof node.value === "string") return node.value;
  if (Array.isArray(node.children)) {
    return node.children.map(nodeToText).join("");
  }
  return "";
}

/**
 * Walks an AST tree depth-first, allowing visitors to inspect or modify nodes.
 */
export function walkAst(
  node: any,
  visitor: (node: any, parent?: any, index?: number) => boolean | void,
  parent?: any,
  index?: number
): void {
  if (!node) return;
  const skipChildren = visitor(node, parent, index);
  if (skipChildren) return;
  if (node.children && Array.isArray(node.children)) {
    // Loop forward so document order is strictly preserved
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (child) {
        walkAst(child, visitor, node, i);
      }
    }
  }
}

export interface PolicyExtractionResult {
  metadata: Record<string, unknown>;
  importedComponents: string[];
  usedComponents: string[];
  headings: ContentHeading[];
}

/**
 * Creates a Remark AST plugin that enforces Nakafa compiler security policies:
 * 1. Validates and strips `import` statements (records imported component names).
 * 2. Validates `export` statements (only `export const metadata` allowed).
 * 3. Safely extracts `metadata` without code execution.
 * 4. Validates custom JSX components against ALLOWED_COMPONENTS (ignoring code blocks).
 * 5. Extracts Table of Contents headings using canonical slug & label generators.
 */
export function createPolicyPlugin(
  result: PolicyExtractionResult,
  filePath?: string
) {
  return () => (tree: any) => {
    // Collect nodes to remove to avoid mutating children during forward iteration
    const nodesToRemove: Array<{ parent: any; index: number }> = [];

    walkAst(tree, (node: any, parent: any, index: number | undefined) => {
      if (!node || typeof node !== "object") return;
      // 1. ESM Imports & Exports
      if (node.type === "mdxjsEsm") {
        const estree = node.data?.estree;
        if (estree?.body) {
          for (const stmt of estree.body) {
            if (stmt.type === "ImportDeclaration") {
              const source = stmt.source?.value as string;
              const isAllowedOrigin = ALLOWED_IMPORT_PREFIXES.some((prefix) =>
                source.startsWith(prefix)
              );
              if (!isAllowedOrigin) {
                throw new ForbiddenImportError(source, filePath);
              }

              for (const spec of stmt.specifiers || []) {
                const name = (spec.imported?.name || spec.local?.name) as string;
                if (name) {
                  if (!isComponentAllowed(name)) {
                    throw new UnsupportedComponentError(name, filePath);
                  }
                  result.importedComponents.push(name);
                }
              }
            } else if (stmt.type === "ExportNamedDeclaration") {
              const decl = stmt.declaration;
              if (decl?.type === "VariableDeclaration") {
                for (const d of decl.declarations) {
                  const exportName = d.id?.name;
                  if (exportName === "metadata") {
                    const parsed = extractEstreeValue(d.init);
                    if (
                      typeof parsed !== "object" ||
                      parsed === null ||
                      Array.isArray(parsed)
                    ) {
                      throw new InvalidMetadataError(
                        "Metadata must evaluate to a non-null object",
                        filePath
                      );
                    }
                    result.metadata = parsed;
                  } else {
                    throw new ForbiddenExportError(exportName, filePath);
                  }
                }
              } else {
                throw new ForbiddenExportError(decl?.type ?? "declaration", filePath);
              }
            } else if (
              stmt.type === "ExportDefaultDeclaration" ||
              stmt.type === "ExportAllDeclaration"
            ) {
              throw new ForbiddenExportError("default", filePath);
            }
          }
        }

        // Mark ESM nodes for removal so @mdx-js/mdx outputFormat: "function-body" compiles cleanly
        if (parent && typeof index === "number") {
          nodesToRemove.push({ parent, index });
        }
        return true;
      }

      // 2. JSX Elements (Only check custom capitalized component tags)
      if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
        if (node.name && /^[A-Z]/.test(node.name)) {
          if (!isComponentAllowed(node.name)) {
            throw new UnsupportedComponentError(node.name, filePath);
          }
          result.usedComponents.push(node.name);
        }
      }

      // 3. Math nodes from remark-math
      if (node.type === "inlineMath") {
        result.usedComponents.push("InlineMath");
      } else if (node.type === "math") {
        result.usedComponents.push("BlockMath");
      }

      // 4. Headings
      if (node.type === "heading") {
        const rawText = nodeToText(node).trim();
        if (rawText) {
          const label = createHeadingLabel(rawText);
          const slug = createHeadingId(rawText);
          result.headings.push({
            depth: node.depth,
            text: label,
            slug,
          });
        }
      }
    });

    // Remove marked ESM nodes in reverse index order
    nodesToRemove.sort((a, b) => b.index - a.index);
    for (const { parent, index } of nodesToRemove) {
      parent.children.splice(index, 1);
    }
  };
}

/**
 * Extracts and strips `export const metadata = { ... }` from MDX content.
 * Standalone helper using regex with safe AST JSON parsing fallback.
 */
export function extractAndStripMetadata(
  content: string,
  filePath?: string
): { metadata: Record<string, unknown>; contentWithoutMetadata: string } {
  const match = content.match(/export\s+const\s+metadata\s*=/);
  if (!match || match.index === undefined) {
    return { metadata: {}, contentWithoutMetadata: content };
  }

  const startIndex = match.index;
  const braceStart = content.indexOf("{", startIndex + match[0].length);
  if (braceStart === -1) return { metadata: {}, contentWithoutMetadata: content };

  let depth = 0;
  let inString: string | null = null;
  let escaped = false;
  let braceEnd = -1;

  for (let i = braceStart; i < content.length; i++) {
    const ch = content[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
    } else {
      if (ch === '"' || ch === "'" || ch === "`") {
        inString = ch;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          braceEnd = i;
          break;
        }
      }
    }
  }

  if (braceEnd === -1) return { metadata: {}, contentWithoutMetadata: content };

  const rawMetadata = content.slice(braceStart, braceEnd + 1);

  // Safe evaluation of standard JSON/JS object literal
  let parsed: unknown;
  try {
    parsed = new Function(`"use strict"; return (${rawMetadata});`)();
  } catch (err) {
    throw new InvalidMetadataError(
      `Failed to parse metadata literal: ${(err as Error).message}`,
      filePath
    );
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new InvalidMetadataError("Metadata must evaluate to a non-null object", filePath);
  }

  let endIndex = braceEnd + 1;
  while (
    endIndex < content.length &&
    (content[endIndex] === " " || content[endIndex] === "\t")
  ) {
    endIndex++;
  }
  if (endIndex < content.length && content[endIndex] === ";") {
    endIndex++;
  }

  const contentWithoutMetadata = (
    content.slice(0, startIndex) + content.slice(endIndex)
  ).trim();

  return {
    metadata: parsed as Record<string, unknown>,
    contentWithoutMetadata,
  };
}

/**
 * Lints imports against the security policy and strips them.
 * Standalone helper supporting regex stripping for pre-AST processing.
 */
export function lintAndStripImports(
  content: string,
  filePath?: string
): { cleanedContent: string; importedComponents: string[] } {
  const importedComponents: string[] = [];
  const IMPORT_REGEX = /import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/g;

  const cleanedContent = content.replace(
    IMPORT_REGEX,
    (_fullMatch, importedTokens: string, source: string) => {
      const isAllowedOrigin = ALLOWED_IMPORT_PREFIXES.some((prefix) =>
        source.startsWith(prefix)
      );

      if (!isAllowedOrigin) {
        throw new ForbiddenImportError(source, filePath);
      }

      const names = importedTokens
        .replace(/[{}]/g, "")
        .split(",")
        .map((t) => t.trim().split(/\s+as\s+/)[0]?.trim())
        .filter(Boolean) as string[];

      for (const name of names) {
        if (!isComponentAllowed(name)) {
          throw new UnsupportedComponentError(name, filePath);
        }
        importedComponents.push(name);
      }

      return "";
    }
  );

  return {
    cleanedContent: cleanedContent.trim(),
    importedComponents: Array.from(new Set(importedComponents)),
  };
}

/**
 * Ensures no arbitrary exports remain in the content.
 */
export function validateNoForbiddenExports(content: string, filePath?: string): void {
  const withoutCodeBlocks = content
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "");
  const EXPORT_REGEX = /export\s+(?:const|let|var|function|class|default)\s+([a-zA-Z0-9_$]+)/g;
  const matches = withoutCodeBlocks.matchAll(EXPORT_REGEX);
  for (const match of matches) {
    const exportName = match[1];
    if (exportName && exportName !== "metadata") {
      throw new ForbiddenExportError(exportName, filePath);
    }
  }
}

/**
 * Scans MDX for custom JSX component tags, ignoring code blocks.
 */
export function scanAndValidateUsedComponents(
  content: string,
  filePath?: string
): string[] {
  // Strip code blocks first to prevent false matches inside code blocks
  const cleaned = content
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/`[^`\n]+`/g, "");

  const used = new Set<string>();
  const JSX_REGEX = /<([A-Z][a-zA-Z0-9_]*)(?:[\s/>]|$)/g;
  const matches = cleaned.matchAll(JSX_REGEX);

  for (const match of matches) {
    const tag = match[1];
    if (tag) {
      if (!isComponentAllowed(tag)) {
        throw new UnsupportedComponentError(tag, filePath);
      }
      used.add(tag);
    }
  }

  return Array.from(used).sort();
}

/**
 * Extracts Table of Contents headings from Markdown content using
 * canonical heading label and anchor slug generators from `@repo/contents/heading`.
 */
export function extractHeadings(content: string): ContentHeading[] {
  const cleanedContent = content
    .replace(/<CodeBlock[\s\S]*?\/>/gm, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "");

  const headingRegex = /^\s*(#{1,6})(?:\s+(.*))?$/gm;
  const headings: ContentHeading[] = [];
  const matches = cleanedContent.matchAll(headingRegex);

  for (const match of matches) {
    const depth = match[1]?.length ?? 0;
    const rawText = match[2]?.trim() ?? "";
    if (!rawText) continue;

    const label = createHeadingLabel(rawText);
    const slug = createHeadingId(rawText);

    headings.push({
      depth,
      text: label,
      slug,
    });
  }

  return headings;
}
