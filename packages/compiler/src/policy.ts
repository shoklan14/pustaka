import {
  ALLOWED_COMPONENTS,
  type AllowedComponent,
  type ContentHeading,
  computeRendererManifestHash,
  isComponentAllowed,
} from "@shoklan/pustaka-contracts";
import { createHeadingId, createHeadingLabel } from "./heading";

export {
  ALLOWED_COMPONENTS,
  type AllowedComponent,
  computeRendererManifestHash,
  isComponentAllowed,
};

export class ForbiddenImportError extends Error {
  constructor(
    public readonly source: string,
    public readonly fileInfo?: string
  ) {
    super(
      `Forbidden import '${source}'${fileInfo ? ` in ${fileInfo}` : ""}. Authored MDX must not contain any import statements (ADR 0001).`
    );
    this.name = "ForbiddenImportError";
  }
}

export class ForbiddenExportError extends Error {
  constructor(
    public readonly exportName: string,
    public readonly fileInfo?: string
  ) {
    super(
      `Forbidden export '${exportName}'${fileInfo ? ` in ${fileInfo}` : ""}. Authored MDX may only contain a single standalone 'export const metadata = { ... }' declaration.`
    );
    this.name = "ForbiddenExportError";
  }
}

export class UnsupportedComponentError extends Error {
  constructor(
    public readonly componentName: string,
    public readonly fileInfo?: string
  ) {
    super(
      `Unsupported component '<${componentName}>'${fileInfo ? ` in ${fileInfo}` : ""}. Component is not registered in the audited ALLOWED_COMPONENTS manifest.`
    );
    this.name = "UnsupportedComponentError";
  }
}

export class InvalidMetadataError extends Error {
  constructor(
    public readonly details: string,
    public readonly fileInfo?: string
  ) {
    super(`Invalid metadata${fileInfo ? ` in ${fileInfo}` : ""}: ${details}`);
    this.name = "InvalidMetadataError";
  }
}

/**
 * Raw HTML elements that can execute script, load active/external documents,
 * submit data, or alter page-level behaviour. Authored MDX must use approved
 * components instead.
 */
const FORBIDDEN_INTRINSIC_ELEMENTS = new Set([
  "base",
  "button",
  "embed",
  "foreignobject",
  "form",
  "frame",
  "frameset",
  "iframe",
  "input",
  "link",
  "meta",
  "object",
  "script",
  "select",
  "style",
  "textarea",
]);

const URL_ATTRIBUTES = new Set([
  "action",
  "formaction",
  "href",
  "poster",
  "src",
  "xlink:href",
]);
const DANGEROUS_URL_SCHEME = /^\s*(?:javascript|vbscript|data):/i;

/** Flags inline event handlers, `srcdoc`, and script-capable URL attributes. */
function isDangerousJsxAttribute(name: string, value: unknown): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith("on") || lower === "srcdoc") {
    return true;
  }
  return (
    URL_ATTRIBUTES.has(lower) &&
    typeof value === "string" &&
    DANGEROUS_URL_SCHEME.test(value)
  );
}

export class ExecutablePolicyError extends Error {
  constructor(
    public readonly rule: string,
    public readonly identifier?: string,
    public readonly fileInfo?: string
  ) {
    super(
      `Executable policy violation (${rule}${identifier ? `: ${identifier}` : ""})${fileInfo ? ` in ${fileInfo}` : ""}.`
    );
    this.name = "ExecutablePolicyError";
  }
}

const FORBIDDEN_IDENTIFIERS = new Set([
  "require",
  "eval",
  "Function",
  "process",
  "globalThis",
  "fetch",
  "WebSocket",
  "EventSource",
  "Reflect",
  "Proxy",
]);

const FORBIDDEN_PROPERTIES = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

const FORBIDDEN_OBJECT_METHODS = new Set([
  "getPrototypeOf",
  "setPrototypeOf",
  "defineProperty",
  "defineProperties",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
]);

/**
 * Strictly decodes static JavaScript literal arrays and plain objects directly
 * from an MDX ESTree node — never by regex, eval, or new Function() (ADR 0001).
 */
export function extractEstreeValue(expr: any, filePath?: string): unknown {
  if (!expr || typeof expr !== "object") {
    throw new InvalidMetadataError("Missing literal expression", filePath);
  }
  if (expr.type === "Literal") {
    if (typeof expr.value === "number" && !Number.isFinite(expr.value)) {
      throw new InvalidMetadataError(
        "Metadata numbers must be finite literals",
        filePath
      );
    }
    return expr.value;
  }
  if (expr.type === "TemplateLiteral" && expr.expressions?.length === 0) {
    return expr.quasis?.[0]?.value?.cooked ?? "";
  }
  if (expr.type === "ArrayExpression") {
    return expr.elements.map((el: any) => {
      if (!el || el.type === "SpreadElement") {
        throw new InvalidMetadataError(
          "Spreads and sparse holes are forbidden in metadata arrays",
          filePath
        );
      }
      return extractEstreeValue(el, filePath);
    });
  }
  if (expr.type === "ObjectExpression") {
    const obj: Record<string, unknown> = {};
    for (const prop of expr.properties) {
      if (prop.type !== "Property" || prop.computed || prop.method || prop.shorthand) {
        throw new InvalidMetadataError(
          "Computed properties, spreads, and shorthands are forbidden in metadata objects",
          filePath
        );
      }
      const key =
        prop.key.type === "Identifier"
          ? prop.key.name
          : prop.key.type === "Literal" && typeof prop.key.value === "string"
            ? prop.key.value
            : null;
      if (!key || FORBIDDEN_PROPERTIES.has(key)) {
        throw new InvalidMetadataError(
          `Invalid or forbidden metadata property key '${String(key)}'`,
          filePath
        );
      }
      obj[key] = extractEstreeValue(prop.value, filePath);
    }
    return obj;
  }
  if (expr.type === "UnaryExpression" && (expr.operator === "-" || expr.operator === "+")) {
    const inner = extractEstreeValue(expr.argument, filePath);
    if (typeof inner !== "number") {
      throw new InvalidMetadataError(
        "Unary operator in metadata must apply to a numeric literal",
        filePath
      );
    }
    return expr.operator === "-" ? -inner : +inner;
  }
  throw new InvalidMetadataError(
    `Dynamic expression '${expr.type}' is forbidden in metadata`,
    filePath
  );
}

/** Walks an ESTree AST enforcing Aksara's ADR 0001 executable expression policy. */
function inspectEstreeNode(node: any, filePath?: string): void {
  if (!node || typeof node !== "object") {
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      inspectEstreeNode(item, filePath);
    }
    return;
  }

  if (node.type === "ImportExpression") {
    throw new ExecutablePolicyError("dynamic-import", undefined, filePath);
  }

  if (
    node.type === "MetaProperty" &&
    node.meta?.name === "import" &&
    node.property?.name === "meta"
  ) {
    throw new ExecutablePolicyError("import-meta", "import.meta", filePath);
  }

  if (
    node.type === "JSXAttribute" &&
    node.name?.type === "JSXIdentifier" &&
    node.name.name === "dangerouslySetInnerHTML"
  ) {
    throw new ExecutablePolicyError(
      "dangerous-jsx-attribute",
      "dangerouslySetInnerHTML",
      filePath
    );
  }

  if (node.type === "Identifier" && FORBIDDEN_IDENTIFIERS.has(node.name)) {
    throw new ExecutablePolicyError(node.name, node.name, filePath);
  }

  if (node.type === "MemberExpression") {
    if (node.computed) {
      const prop = node.property;
      const isStaticLiteral =
        prop?.type === "Literal" &&
        (typeof prop.value === "string" ||
          (typeof prop.value === "number" && Number.isFinite(prop.value)));
      if (!isStaticLiteral) {
        throw new ExecutablePolicyError(
          "dynamic-computed-property",
          undefined,
          filePath
        );
      }
      if (typeof prop.value === "string" && FORBIDDEN_PROPERTIES.has(prop.value)) {
        throw new ExecutablePolicyError(
          "prototype-escape",
          prop.value,
          filePath
        );
      }
    } else if (node.property?.type === "Identifier") {
      if (FORBIDDEN_PROPERTIES.has(node.property.name)) {
        throw new ExecutablePolicyError(
          "prototype-escape",
          node.property.name,
          filePath
        );
      }
      if (
        node.object?.type === "Identifier" &&
        node.object.name === "Object" &&
        FORBIDDEN_OBJECT_METHODS.has(node.property.name)
      ) {
        throw new ExecutablePolicyError(
          "prototype-reflection",
          `Object.${node.property.name}`,
          filePath
        );
      }
    }
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "start" || key === "end" || key === "position") {
      continue;
    }
    if (value && typeof value === "object") {
      if (
        node.type === "Property" &&
        !node.computed &&
        key === "key"
      ) {
        continue;
      }
      if (
        node.type === "MemberExpression" &&
        !node.computed &&
        key === "property"
      ) {
        continue;
      }
      inspectEstreeNode(value, filePath);
    }
  }
}

/** Recursively extracts plain text from an mdast node tree. */
export function nodeToText(node: any): string {
  if (!node) return "";
  if (typeof node.value === "string") return node.value;
  if (Array.isArray(node.children)) {
    return node.children.map(nodeToText).join("");
  }
  return "";
}

/** Walks an AST tree depth-first, allowing visitors to inspect or modify nodes. */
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
  hasMetadata: boolean;
  usedComponents: string[];
  headings: ContentHeading[];
}

/**
 * Remark AST plugin enforcing Nakafa/Aksara ADR 0001 compiler security policies:
 * 1. Rejects ALL body `import` statements (zero imports permitted in authored MDX).
 * 2. Allows at most one standalone `export const metadata = { ... }` decoded strictly from ESTree.
 * 3. Rejects dynamic imports, import.meta, require, eval, Function, process, globalThis,
 *    network globals, prototype escapes, dynamic computed properties, and dangerouslySetInnerHTML.
 * 4. Validates every capitalized JSX component against ALLOWED_COMPONENTS.
 * 5. Extracts canonical TOC headings.
 */
export function createPolicyPlugin(
  result: PolicyExtractionResult,
  filePath?: string
) {
  return () => (tree: any) => {
    const nodesToRemove: Array<{ parent: any; index: number }> = [];

    walkAst(tree, (node: any, parent: any, index: number | undefined) => {
      if (!node || typeof node !== "object") return;

      // 1. ESM Imports & Exports
      if (node.type === "mdxjsEsm") {
        const estree = node.data?.estree;
        if (!estree?.body) {
          throw new ForbiddenExportError("unknown", filePath);
        }

        for (const stmt of estree.body) {
          if (stmt.type === "ImportDeclaration") {
            const source = String(stmt.source?.value ?? "");
            throw new ForbiddenImportError(source, filePath);
          }

          if (stmt.type === "ExportNamedDeclaration") {
            const decl = stmt.declaration;
            if (
              decl?.type !== "VariableDeclaration" ||
              decl.kind !== "const" ||
              decl.declarations.length !== 1
            ) {
              throw new ForbiddenExportError(
                decl?.type ?? "declaration",
                filePath
              );
            }

            const d = decl.declarations[0];
            const exportName = d?.id?.name;
            if (exportName !== "metadata") {
              throw new ForbiddenExportError(String(exportName ?? "unknown"), filePath);
            }

            if (result.hasMetadata) {
              throw new InvalidMetadataError(
                "Duplicate 'export const metadata' declaration",
                filePath
              );
            }

            const parsed = extractEstreeValue(d.init, filePath);
            if (
              typeof parsed !== "object" ||
              parsed === null ||
              Array.isArray(parsed)
            ) {
              throw new InvalidMetadataError(
                "Metadata must be a plain object literal",
                filePath
              );
            }
            result.metadata = parsed as Record<string, unknown>;
            result.hasMetadata = true;
          } else if (
            stmt.type === "ExportDefaultDeclaration" ||
            stmt.type === "ExportAllDeclaration"
          ) {
            throw new ForbiddenExportError("default", filePath);
          } else {
            throw new ForbiddenExportError(stmt.type ?? "statement", filePath);
          }
        }

        if (parent && typeof index === "number") {
          nodesToRemove.push({ parent, index });
        }
        return true;
      }

      // 2. Embedded MDX expressions
      if (
        node.type === "mdxFlowExpression" ||
        node.type === "mdxTextExpression"
      ) {
        if (node.data?.estree) {
          inspectEstreeNode(node.data.estree, filePath);
        }
      }

      // 3. JSX Elements & Attributes
      if (
        node.type === "mdxJsxFlowElement" ||
        node.type === "mdxJsxTextElement"
      ) {
        if (node.name && /^[A-Z]/.test(node.name)) {
          if (!isComponentAllowed(node.name)) {
            throw new UnsupportedComponentError(node.name, filePath);
          }
          result.usedComponents.push(node.name);
        } else if (
          typeof node.name === "string" &&
          FORBIDDEN_INTRINSIC_ELEMENTS.has(node.name.toLowerCase())
        ) {
          throw new ExecutablePolicyError(
            "dangerous-jsx-element",
            node.name,
            filePath
          );
        }
        if (Array.isArray(node.attributes)) {
          for (const attr of node.attributes) {
            if (
              attr?.name === "dangerouslySetInnerHTML" ||
              (typeof attr?.name === "string" &&
                isDangerousJsxAttribute(attr.name, attr.value))
            ) {
              throw new ExecutablePolicyError(
                "dangerous-jsx-attribute",
                String(attr.name),
                filePath
              );
            }
            if (attr?.data?.estree) {
              inspectEstreeNode(attr.data.estree, filePath);
            }
            if (attr?.value?.data?.estree) {
              inspectEstreeNode(attr.value.data.estree, filePath);
            }
          }
        }
      }

      // 4. Math nodes from remark-math
      if (node.type === "inlineMath") {
        result.usedComponents.push("InlineMath");
      } else if (node.type === "math") {
        result.usedComponents.push("BlockMath");
      }

      // 5. Headings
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

    nodesToRemove.sort((a, b) => b.index - a.index);
    for (const { parent, index } of nodesToRemove) {
      parent.children.splice(index, 1);
    }
  };
}
