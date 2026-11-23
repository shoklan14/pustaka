import { Array as Arr, Order, Predicate, Record as Rec, Schema } from "effect";
import { z } from "zod";

/** Key that only an element may carry, so a plain JSON object can never imitate one. */
export const ELEMENT_KEY = "$node" as const;

/** Name of the element that renders its children without an element of its own. */
export const FRAGMENT_NAME = "fragment" as const;

/** Renderer components are capitalized JSX names, never intrinsic tags. */
export const COMPONENT_NAME_PATTERN = /^[A-Z][A-Za-z0-9_]*$/u;

/** Intrinsic HTML tags that the Markdown and MDX pipeline may emit, in code-unit order. */
export const CONTENT_TREE_INTRINSIC_TAGS = [
  "a",
  "blockquote",
  "br",
  "caption",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "details",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "img",
  "input",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "pre",
  "s",
  "section",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
] as const;

export type ContentTreeIntrinsicTag = (typeof CONTENT_TREE_INTRINSIC_TAGS)[number];

const INTRINSIC_TAG_SET = new Set<string>(CONTENT_TREE_INTRINSIC_TAGS);

export function isContentTreeIntrinsicTag(name: string): name is ContentTreeIntrinsicTag {
  return INTRINSIC_TAG_SET.has(name);
}

/** The element name of one tree node: the fragment, an intrinsic tag, or a renderer component. */
export type ContentTreeElementName =
  | typeof FRAGMENT_NAME
  | ContentTreeIntrinsicTag
  | string;

/**
 * A value a prop or a list may hold: JSON data, an element of the tree, or a
 * plain JSON object whose values are tree values.
 */
export type ContentTreeValue =
  | null
  | boolean
  | number
  | string
  | readonly ContentTreeValue[]
  | {
      readonly $node: "element";
      readonly children: readonly ContentTreeChild[];
      readonly name: ContentTreeElementName;
      readonly props: { readonly [key: string]: ContentTreeValue };
    }
  | { readonly [key: string]: ContentTreeValue };

/** One rendered node: its name, its props, and its ordered children. */
export type ContentTreeElement = Extract<
  ContentTreeValue,
  { readonly $node: "element" }
>;

/** Named props of one element, each a JSON value or an element of the tree. */
export type ContentTreeProps = ContentTreeElement["props"];

/** Text, or one element in the order React would render it. */
export type ContentTreeChild = string | ContentTreeElement;

/** Checks whether a string is a valid element name in a content tree. */
export function isValidContentTreeElementName(name: string): boolean {
  return (
    name === FRAGMENT_NAME ||
    isContentTreeIntrinsicTag(name) ||
    COMPONENT_NAME_PATTERN.test(name)
  );
}

/** Zod schema for ContentTreeElementName */
export const ContentTreeElementNameZodSchema = z
  .string()
  .refine(isValidContentTreeElementName, {
    message:
      "Expected 'fragment', an allowed intrinsic HTML tag, or a capitalized renderer component name.",
  });

/** Recursive Zod schema for ContentTreeValue */
export const ContentTreeValueZodSchema: z.ZodType<ContentTreeValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number().refine(Number.isFinite, { message: "Expected finite number" }),
    z.string(),
    z.array(ContentTreeValueZodSchema),
    ContentTreeElementZodSchema,
    ContentTreePropsZodSchema,
  ])
);

/** Recursive Zod schema for ContentTreeProps */
export const ContentTreePropsZodSchema: z.ZodType<ContentTreeProps> = z.lazy(() =>
  z
    .record(z.string(), ContentTreeValueZodSchema)
    .refine((props) => !Object.prototype.hasOwnProperty.call(props, ELEMENT_KEY), {
      message: "Expected props without the reserved element key '$node'.",
    })
);

/** Recursive Zod schema for ContentTreeChild */
export const ContentTreeChildZodSchema: z.ZodType<ContentTreeChild> = z.lazy(() =>
  z.union([z.string(), ContentTreeElementZodSchema])
);

/** Zod schema for any ContentTreeElement */
export const ContentTreeElementZodSchema: z.ZodType<ContentTreeElement> = z.lazy(() =>
  z.object({
    $node: z.literal("element"),
    name: ContentTreeElementNameZodSchema,
    props: ContentTreePropsZodSchema,
    children: z.array(ContentTreeChildZodSchema),
  })
);

/** Zod schema for root ContentTree (must be a fragment) */
export const ContentTreeZodSchema: z.ZodType<ContentTreeElement> =
  ContentTreeElementZodSchema.refine((tree) => tree.name === FRAGMENT_NAME, {
    message: "Expected the fragment as the content tree root.",
  });

/** Effect Schema for ContentTreeElement */
export const ContentTreeElementSchema: Schema.Schema<ContentTreeElement> =
  Schema.suspend(
    (): Schema.Schema<ContentTreeElement> =>
      Schema.Struct({
        $node: Schema.Literal("element"),
        children: Schema.Array(
          Schema.Union(Schema.String, ContentTreeElementSchema)
        ),
        name: Schema.String.pipe(
          Schema.filter(isValidContentTreeElementName, {
            message: () =>
              "Expected 'fragment', an allowed intrinsic HTML tag, or a capitalized renderer component name.",
          })
        ),
        props: Schema.Record({
          key: Schema.String,
          value: Schema.Unknown as Schema.Schema<ContentTreeValue>,
        }).pipe(
          Schema.filter(
            (props) => !Predicate.hasProperty(props, ELEMENT_KEY),
            {
              message: () => "Expected props without the reserved element key.",
            }
          )
        ),
      })
  );

/** The signed content tree: the fragment that the web renderer draws with its component map. */
export const ContentTreeSchema = ContentTreeElementSchema.pipe(
  Schema.filter((tree) => tree.name === FRAGMENT_NAME, {
    message: () => "Expected the fragment as the content tree root.",
  })
);

/** Encodes a primitive or string value as standard JSON text, normalizing -0 to 0. */
function encodeJsonText(value: unknown): string {
  if (typeof value === "number" && Object.is(value, -0)) {
    return "0";
  }
  return JSON.stringify(value);
}

/** Checks whether a tree value is an element rather than JSON data. */
export function isContentTreeElement(
  value: ContentTreeValue
): value is ContentTreeElement {
  return (
    Predicate.isObject(value) &&
    !Arr.isArray(value) &&
    Predicate.hasProperty(value, ELEMENT_KEY) &&
    (value as { $node?: unknown }).$node === "element"
  );
}

/** Checks whether a tree value is a list of tree values. */
function isList(value: ContentTreeValue): value is readonly ContentTreeValue[] {
  return Arr.isArray(value);
}

/** Checks whether a tree value is a plain props object. */
function isProps(value: ContentTreeValue): value is ContentTreeProps {
  return Predicate.isObject(value) && !Arr.isArray(value);
}

/**
 * Writes one props object as JSON text with its keys in code-unit order. The
 * text is assembled by hand, so no formatter or key sort can change its bytes.
 */
function canonicalPropsText(props: ContentTreeProps): string {
  const entries = Arr.sortWith(
    Rec.toEntries(props),
    ([key]) => key,
    Order.string
  );
  const texts = Arr.map(
    entries,
    ([key, value]) => `${encodeJsonText(key)}:${canonicalValueText(value)}`
  );
  return `{${Arr.join(texts, ",")}}`;
}

/** Writes one tree value as JSON text in the one canonical form. */
function canonicalValueText(value: ContentTreeValue): string {
  if (isContentTreeElement(value)) {
    return canonicalElementText(value);
  }
  if (isList(value)) {
    return `[${Arr.join(Arr.map(value, canonicalValueText), ",")}]`;
  }
  if (isProps(value)) {
    return canonicalPropsText(value);
  }
  return encodeJsonText(value);
}

/** Writes one element as JSON text with its fields in the declared order. */
function canonicalElementText(element: ContentTreeElement): string {
  const children = Arr.join(
    Arr.map(element.children, (child) =>
      typeof child === "string"
        ? encodeJsonText(child)
        : canonicalElementText(child)
    ),
    ","
  );
  return `{"$node":"element","name":${encodeJsonText(element.name)},"props":${canonicalPropsText(element.props)},"children":[${children}]}`;
}

/** Serializes the tree as the exact JSON text that hashes and signatures cover. */
export function canonicalizeContentTree(tree: ContentTreeElement): string {
  return canonicalElementText(tree);
}

/** Checks whether an element name is a renderer component, not the fragment or an intrinsic tag. */
export function isComponentElementName(name: ContentTreeElementName): boolean {
  return name !== FRAGMENT_NAME && !isContentTreeIntrinsicTag(name);
}

/** Collects the component names of one element and of every element nested beneath it. */
function componentNamesOfElement(
  element: ContentTreeElement
): readonly string[] {
  const own = isComponentElementName(element.name) ? [element.name] : [];
  return [
    ...own,
    ...Arr.flatMap(element.children, (child) =>
      typeof child === "string" ? [] : componentNamesOfElement(child)
    ),
    ...Arr.flatMap(Object.values(element.props), componentNamesOfValue),
  ];
}

/** Collects the component names of one prop value, which may hold lists, objects, and elements. */
function componentNamesOfValue(value: ContentTreeValue): readonly string[] {
  if (isContentTreeElement(value)) {
    return componentNamesOfElement(value);
  }
  if (isList(value)) {
    return Arr.flatMap(value, componentNamesOfValue);
  }
  if (isProps(value)) {
    return Arr.flatMap(Object.values(value), componentNamesOfValue);
  }
  return [];
}

/** Lists the renderer components that one tree uses, once each, in first-use order. */
export function contentTreeComponentNames(
  tree: ContentTreeElement
): readonly string[] {
  return Arr.dedupe(componentNamesOfElement(tree));
}
