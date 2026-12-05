import { runSync } from "@mdx-js/mdx";
import type { ContentTreeElement } from "@shoklan14/pustaka-contracts/tree";
import { createTreeRuntime, TreeCall } from "./runtime";
import { serializeContentTree } from "./serialize";

export const MAX_CAUSE_MESSAGE_LENGTH = 512;

export class ContentTreeEvaluationError extends Error {
  readonly contentKey: string;
  readonly sourcePath?: string;
  readonly causeMessage?: string;

  constructor(input: {
    readonly cause: unknown;
    readonly causeMessage?: string;
    readonly contentKey: string;
    readonly message: string;
    readonly sourcePath?: string;
  }) {
    super(
      `${input.message} [${input.contentKey}]${
        input.causeMessage ? `: ${input.causeMessage}` : ""
      }`
    );
    this.name = "ContentTreeEvaluationError";
    this.contentKey = input.contentKey;
    this.sourcePath = input.sourcePath;
    this.causeMessage = input.causeMessage;
  }
}

function causeMessageOf(cause: unknown): string | undefined {
  if (cause instanceof Error) {
    return cause.message.slice(0, MAX_CAUSE_MESSAGE_LENGTH);
  }
  if (typeof cause === "string") {
    return cause.slice(0, MAX_CAUSE_MESSAGE_LENGTH);
  }
  return undefined;
}

export interface EvaluateContentTreeInput {
  readonly compiledCode: string;
  readonly componentNames: readonly string[];
  readonly contentKey: string;
  readonly sourcePath?: string;
}

/**
 * Evaluates one compiled function body once in Node at publish time, after the
 * authored source policy has passed, and returns the serialized ContentTreeElement.
 * The web runtime renders this data tree directly and never evaluates code.
 */
export function evaluateContentTree(
  input: EvaluateContentTreeInput
): ContentTreeElement {
  const runtime = createTreeRuntime(input.componentNames);
  let root: unknown;
  try {
    const mdxModule = runSync(input.compiledCode, runtime);
    root = mdxModule.default({ components: runtime.components });
  } catch (cause) {
    throw new ContentTreeEvaluationError({
      cause,
      causeMessage: causeMessageOf(cause),
      contentKey: input.contentKey,
      message: "Evaluating the compiled document body failed.",
      sourcePath: input.sourcePath,
    });
  }

  if (!(root instanceof TreeCall)) {
    throw new ContentTreeEvaluationError({
      cause: root,
      contentKey: input.contentKey,
      message: "The compiled document body must return one element.",
      sourcePath: input.sourcePath,
    });
  }

  return serializeContentTree(root, {
    contentKey: input.contentKey,
    sourcePath: input.sourcePath,
  });
}
