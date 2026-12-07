import { createHash, timingSafeEqual } from "node:crypto";
import {
  ContentByteLimitExceededError,
  ContentTreeEvaluationError,
  ContentTreePolicyError,
  compileMdxContent,
  ExecutablePolicyError,
  ForbiddenExportError,
  ForbiddenImportError,
  InvalidMetadataError,
  UnsupportedComponentError,
} from "@pustaka/compiler";
import {
  canonicalizeContentTree,
  ContentKeySchema,
  ExercisesChoicesSchema,
  LocaleSchema,
  MAX_CONTENT_TREE_BYTES,
  MAX_PLAIN_TEXT_BYTES,
  MAX_RAW_MDX_BYTES,
  RendererDomainSchema,
} from "@shoklan/pustaka-contracts";
import { z } from "zod";

export const MAX_COMPILE_REQUEST_BODY_BYTES = 262_144; // 256 KiB

export interface CompileByteMetrics {
  rawMdxBytes: number;
  maxRawMdxBytes: number;
  contentTreeBytes?: number;
  maxContentTreeBytes: number;
  plainTextBytes?: number;
  maxPlainTextBytes: number;
}

export interface CompileDiagnostic {
  code: string;
  message: string;
  field: string;
  byteMetrics?: CompileByteMetrics;
}

const CompileRequestEnvelopeSchema = z.object({
  contentKey: ContentKeySchema,
  locale: LocaleSchema,
  rendererDomain: RendererDomainSchema,
  rawMdx: z.string(),
  answerRawMdx: z.string().optional(),
  choices: z.unknown().optional(),
  compiledAt: z.number().int().nonnegative().optional(),
});

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function isAuthorizedBearer(
  authHeader: string | null,
  expectedToken: string | undefined
): boolean {
  if (!expectedToken || !authHeader) {
    return false;
  }
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const providedToken = match?.[1]?.trim();
  if (!providedToken) {
    return false;
  }
  return timingSafeEqual(
    sha256Digest(providedToken),
    sha256Digest(expectedToken)
  );
}

function baseByteMetrics(rawMdx: string): CompileByteMetrics {
  return {
    rawMdxBytes: Buffer.byteLength(rawMdx, "utf8"),
    maxRawMdxBytes: MAX_RAW_MDX_BYTES,
    maxContentTreeBytes: MAX_CONTENT_TREE_BYTES,
    maxPlainTextBytes: MAX_PLAIN_TEXT_BYTES,
  };
}

function mapCompileError(
  err: unknown,
  activeField: "rawMdx" | "answerRawMdx",
  metrics: CompileByteMetrics
): { diagnostic: CompileDiagnostic; byteMetrics: CompileByteMetrics } {
  if (err instanceof ForbiddenImportError) {
    return {
      diagnostic: {
        code: "FORBIDDEN_IMPORT",
        message: err.message,
        field: activeField,
      },
      byteMetrics: metrics,
    };
  }
  if (err instanceof ForbiddenExportError) {
    return {
      diagnostic: {
        code: "FORBIDDEN_EXPORT",
        message: err.message,
        field: activeField,
      },
      byteMetrics: metrics,
    };
  }
  if (err instanceof UnsupportedComponentError) {
    return {
      diagnostic: {
        code: "UNSUPPORTED_COMPONENT",
        message: err.message,
        field: activeField,
      },
      byteMetrics: metrics,
    };
  }
  if (err instanceof InvalidMetadataError) {
    return {
      diagnostic: {
        code: "INVALID_METADATA",
        message: err.message,
        field: activeField,
      },
      byteMetrics: metrics,
    };
  }
  if (err instanceof ExecutablePolicyError) {
    return {
      diagnostic: {
        code: "EXECUTABLE_POLICY_VIOLATION",
        message: err.message,
        field: activeField,
      },
      byteMetrics: metrics,
    };
  }
  if (err instanceof ContentByteLimitExceededError) {
    const updatedMetrics: CompileByteMetrics = {
      ...metrics,
      ...(err.field === "rawMdx" ? { rawMdxBytes: err.actualBytes } : {}),
      ...(err.field === "contentTree"
        ? { contentTreeBytes: err.actualBytes }
        : {}),
      ...(err.field === "plainText"
        ? { plainTextBytes: err.actualBytes }
        : {}),
    };
    return {
      diagnostic: {
        code: "BYTE_LIMIT_EXCEEDED",
        message: err.message,
        field: err.field,
        byteMetrics: updatedMetrics,
      },
      byteMetrics: updatedMetrics,
    };
  }
  if (err instanceof ContentTreeEvaluationError) {
    return {
      diagnostic: {
        code: "CONTENT_TREE_EVALUATION_ERROR",
        message: err.message,
        field: activeField,
      },
      byteMetrics: metrics,
    };
  }
  if (err instanceof ContentTreePolicyError) {
    return {
      diagnostic: {
        code: "CONTENT_TREE_POLICY_ERROR",
        message: err.message,
        field: err.prop ?? activeField,
      },
      byteMetrics: metrics,
    };
  }

  const message =
    err instanceof Error ? err.message : "Failed to parse MDX document";
  return {
    diagnostic: {
      code: "MDX_SYNTAX_ERROR",
      message,
      field: activeField,
    },
    byteMetrics: metrics,
  };
}

export async function handleCompileRequest(
  request: Request,
  options: { serviceToken?: string }
): Promise<Response> {
  if (
    !isAuthorizedBearer(
      request.headers.get("authorization"),
      options.serviceToken
    )
  ) {
    return Response.json(
      {
        ok: false,
        diagnostics: [
          {
            code: "UNAUTHORIZED",
            message: "Missing or invalid Bearer token.",
            field: "authorization",
          },
        ],
      },
      { status: 401 }
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_COMPILE_REQUEST_BODY_BYTES
    ) {
      return Response.json(
        {
          ok: false,
          diagnostics: [
            {
              code: "PAYLOAD_TOO_LARGE",
              message: `Request body exceeds maximum size of ${MAX_COMPILE_REQUEST_BODY_BYTES} bytes.`,
              field: "body",
            },
          ],
        },
        { status: 413 }
      );
    }
  }

  const bodyBytes = new Uint8Array(await request.arrayBuffer());
  if (bodyBytes.byteLength > MAX_COMPILE_REQUEST_BODY_BYTES) {
    return Response.json(
      {
        ok: false,
        diagnostics: [
          {
            code: "PAYLOAD_TOO_LARGE",
            message: `Request body (${bodyBytes.byteLength} bytes) exceeds maximum size of ${MAX_COMPILE_REQUEST_BODY_BYTES} bytes.`,
            field: "body",
          },
        ],
      },
      { status: 413 }
    );
  }

  let rawJson: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
    rawJson = JSON.parse(text);
  } catch {
    return Response.json(
      {
        ok: false,
        diagnostics: [
          {
            code: "INVALID_JSON",
            message: "Request body must be valid UTF-8 JSON.",
            field: "body",
          },
        ],
      },
      { status: 400 }
    );
  }

  const envelopeResult = CompileRequestEnvelopeSchema.safeParse(rawJson);
  if (!envelopeResult.success) {
    return Response.json(
      {
        ok: false,
        diagnostics: envelopeResult.error.issues.map((issue) => ({
          code: "INVALID_REQUEST",
          message: issue.message,
          field: issue.path.join(".") || "body",
        })),
      },
      { status: 400 }
    );
  }

  const payload = envelopeResult.data;
  const metrics = baseByteMetrics(payload.rawMdx);

  if (payload.choices !== undefined) {
    const parsedChoices = ExercisesChoicesSchema.safeParse(payload.choices);
    if (!parsedChoices.success) {
      return Response.json(
        {
          ok: false,
          diagnostics: [
            {
              code: "INVALID_CHOICES",
              message: parsedChoices.error.issues
                .map((i) => `${i.path.join(".")}: ${i.message}`)
                .join("; "),
              field: "choices",
            },
          ],
          byteMetrics: metrics,
        },
        { status: 422 }
      );
    }
    const hasCorrectAnswer = parsedChoices.data.en.some(
      (choice) => choice.value === true
    );
    if (!hasCorrectAnswer) {
      return Response.json(
        {
          ok: false,
          diagnostics: [
            {
              code: "INVALID_CHOICES",
              message:
                "choices.en must contain at least one choice with value: true.",
              field: "choices",
            },
          ],
          byteMetrics: metrics,
        },
        { status: 422 }
      );
    }
  }

  let activeField: "rawMdx" | "answerRawMdx" = "rawMdx";
  try {
    const mainResult = await compileMdxContent({
      content: payload.rawMdx,
      contentKey: payload.contentKey,
      locale: payload.locale,
      rendererDomain: payload.rendererDomain,
      compiledAt: payload.compiledAt,
    });

    const contentTreeBytes = Buffer.byteLength(
      canonicalizeContentTree(mainResult.contentTree),
      "utf8"
    );
    const plainTextBytes = Buffer.byteLength(mainResult.plainText, "utf8");
    const completedMetrics: CompileByteMetrics = {
      rawMdxBytes: metrics.rawMdxBytes,
      maxRawMdxBytes: MAX_RAW_MDX_BYTES,
      contentTreeBytes,
      maxContentTreeBytes: MAX_CONTENT_TREE_BYTES,
      plainTextBytes,
      maxPlainTextBytes: MAX_PLAIN_TEXT_BYTES,
    };

    let answerSourceHash: string | null = null;
    let answerContentTree: typeof mainResult.contentTree | null = null;
    const combinedRequiredComponents = new Set(mainResult.requiredComponents);

    if (payload.answerRawMdx !== undefined) {
      activeField = "answerRawMdx";
      const answerResult = await compileMdxContent({
        content: payload.answerRawMdx,
        contentKey: `${payload.contentKey}/answer`,
        locale: payload.locale,
        rendererDomain: "exercises",
        compiledAt: payload.compiledAt,
      });
      answerSourceHash = answerResult.sourceHash;
      answerContentTree = answerResult.contentTree;
      for (const comp of answerResult.requiredComponents) {
        combinedRequiredComponents.add(comp);
      }
    }

    return Response.json(
      {
        ok: true,
        sourceHash: mainResult.sourceHash,
        answerSourceHash,
        contentTree: mainResult.contentTree,
        answerContentTree,
        plainText: mainResult.plainText,
        headings: mainResult.headings,
        metadata: mainResult.metadata,
        requiredComponents: Array.from(combinedRequiredComponents).sort(),
        byteMetrics: completedMetrics,
        diagnostics: [],
      },
      { status: 200 }
    );
  } catch (err) {
    const mapped = mapCompileError(err, activeField, metrics);
    return Response.json(
      {
        ok: false,
        diagnostics: [mapped.diagnostic],
        byteMetrics: mapped.byteMetrics,
      },
      { status: 422 }
    );
  }
}
