import {
  type ContentTreeChild,
  type ContentTreeElement,
  type ContentTreeValue,
  ELEMENT_KEY,
  FRAGMENT_NAME,
  isContentTreeIntrinsicTag,
} from "../../../contracts/src/tree";
import {
  componentNameOf,
  TREE_FRAGMENT,
  TreeCall,
} from "./runtime";

export type ContentTreePolicyReason =
  | "non-finite-number"
  | "not-json"
  | "reserved-key"
  | "unknown-element"
  | "unsupported-child";

export class ContentTreePolicyError extends Error {
  readonly contentKey: string;
  readonly element: string;
  readonly prop: string | null;
  readonly reason: ContentTreePolicyReason;
  readonly sourcePath?: string;

  constructor(input: {
    readonly contentKey: string;
    readonly element: string;
    readonly prop: string | null;
    readonly reason: ContentTreePolicyReason;
    readonly sourcePath?: string;
  }) {
    super(
      `ContentTreePolicyError (${input.reason}) in '${input.contentKey}'${
        input.sourcePath ? ` (${input.sourcePath})` : ""
      } on <${input.element}>${input.prop ? ` prop '${input.prop}'` : ""}`
    );
    this.name = "ContentTreePolicyError";
    this.contentKey = input.contentKey;
    this.element = input.element;
    this.prop = input.prop;
    this.reason = input.reason;
    this.sourcePath = input.sourcePath;
  }
}

export interface TreeSite {
  readonly contentKey: string;
  readonly sourcePath?: string;
}

interface ValueLocation {
  readonly element: string;
  readonly prop: string;
}

const CHILDREN_PROP = "children";

function valueError(
  site: TreeSite,
  location: ValueLocation,
  reason: ContentTreePolicyReason
): ContentTreePolicyError {
  return new ContentTreePolicyError({
    contentKey: site.contentKey,
    element: location.element,
    prop: location.prop,
    reason,
    sourcePath: site.sourcePath,
  });
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function resolveElementName(call: TreeCall, site: TreeSite): string {
  if (call.type === TREE_FRAGMENT) {
    return FRAGMENT_NAME;
  }
  const component = componentNameOf(call.type);
  if (component !== undefined) {
    return component;
  }
  if (typeof call.type === "string" && isContentTreeIntrinsicTag(call.type)) {
    return call.type;
  }
  const element = typeof call.type === "string" ? call.type : "unknown";
  throw new ContentTreePolicyError({
    contentKey: site.contentKey,
    element,
    prop: null,
    reason: "unknown-element",
    sourcePath: site.sourcePath,
  });
}

function serializeNumber(
  value: number,
  site: TreeSite,
  location: ValueLocation
): number {
  if (!Number.isFinite(value)) {
    throw valueError(site, location, "non-finite-number");
  }
  return value === 0 ? 0 : value;
}

function serializeValue(
  value: unknown,
  site: TreeSite,
  location: ValueLocation
): ContentTreeValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    return serializeNumber(value, site, location);
  }
  if (value instanceof TreeCall) {
    return serializeCall(value, site);
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!(i in value) || value[i] === undefined) {
        throw valueError(
          site,
          { ...location, prop: `${location.prop}[${i}]` },
          "not-json"
        );
      }
    }
    return value.map((item, index) =>
      serializeValue(item, site, {
        ...location,
        prop: `${location.prop}[${index}]`,
      })
    );
  }
  if (typeof value === "object" && isPlainObject(value)) {
    return serializeObject(value, site, location);
  }
  throw valueError(site, location, "not-json");
}

function serializeObject(
  value: Record<string, unknown>,
  site: TreeSite,
  location: ValueLocation
): Record<string, ContentTreeValue> {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw valueError(site, location, "not-json");
  }
  const keys = Object.keys(value);
  if (keys.includes(ELEMENT_KEY)) {
    throw valueError(site, location, "reserved-key");
  }
  const result: Record<string, ContentTreeValue> = {};
  for (const key of keys) {
    if (value[key] === undefined) {
      continue;
    }
    result[key] = serializeValue(value[key], site, {
      ...location,
      prop: `${location.prop}.${key}`,
    });
  }
  return result;
}

function serializeChild(
  value: unknown,
  site: TreeSite,
  location: ValueLocation
): ContentTreeChild[] {
  if (value === null || value === undefined || typeof value === "boolean") {
    return [];
  }
  if (typeof value === "string") {
    return [value];
  }
  if (typeof value === "number") {
    return [String(serializeNumber(value, site, location))];
  }
  if (value instanceof TreeCall) {
    return [serializeCall(value, site)];
  }
  if (Array.isArray(value)) {
    const children: ContentTreeChild[] = [];
    for (const item of value) {
      children.push(...serializeChild(item, site, location));
    }
    return children;
  }
  throw valueError(site, location, "unsupported-child");
}

function serializeProps(
  call: TreeCall,
  site: TreeSite,
  element: string
): Record<string, ContentTreeValue> {
  const [symbolKey] = Object.getOwnPropertySymbols(call.props);
  if (symbolKey !== undefined) {
    throw valueError(site, { element, prop: String(symbolKey) }, "not-json");
  }
  const keys = Object.keys(call.props).filter((key) => key !== CHILDREN_PROP);
  if (keys.includes(ELEMENT_KEY)) {
    throw valueError(site, { element, prop: ELEMENT_KEY }, "reserved-key");
  }
  const result: Record<string, ContentTreeValue> = {};
  for (const key of keys) {
    if (call.props[key] === undefined) {
      continue;
    }
    result[key] = serializeValue(call.props[key], site, {
      element,
      prop: key,
    });
  }
  return result;
}

function serializeCall(call: TreeCall, site: TreeSite): ContentTreeElement {
  const name = resolveElementName(call, site);
  const props = serializeProps(call, site, name);
  const children = serializeChild(call.props[CHILDREN_PROP], site, {
    element: name,
    prop: CHILDREN_PROP,
  });
  return {
    $node: "element",
    children,
    name,
    props,
  };
}

export function serializeContentTree(
  root: TreeCall,
  site: TreeSite
): ContentTreeElement {
  const element = serializeCall(root, site);
  return element.name === FRAGMENT_NAME
    ? element
    : {
        $node: "element",
        children: [element],
        name: FRAGMENT_NAME,
        props: {},
      };
}
