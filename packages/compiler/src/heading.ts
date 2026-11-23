/** Converts display text into Nakafa's lowercase, hyphenated anchor form. */
export function toAnchorSlug(text: string): string {
  return text.toLowerCase().replace(/\s+/g, "-");
}

/** Produces the stable anchor used by rendered Markdown headings. */
export function createHeadingId(text: string): string {
  return toAnchorSlug(createHeadingLabel(text));
}

/** Removes MDX markup while retaining readable heading text. */
export function createHeadingLabel(text: string): string {
  return text
    .replace(/<InlineMath[^>]*math="([^"]*)"[^>]*\/>/g, "$1")
    .replace(/<BlockMath[^>]*math="([^"]*)"[^>]*\/>/g, "$1")
    .replace(/<CodeBlock[^>]*\/>/g, "[Code]")
    .replace(/<[^>]*>/g, "")
    .replace(/\\([a-zA-Z]+)/g, "$1")
    .trim();
}
