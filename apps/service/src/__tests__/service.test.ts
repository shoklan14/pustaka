import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AKSARA_COMPILER_VERSION,
  ALLOWED_COMPONENTS,
  createRendererManifest,
  MAX_CONTENT_TREE_BYTES,
  MAX_PLAIN_TEXT_BYTES,
  MAX_RAW_MDX_BYTES,
  MDX_COMPILER_VERSION,
} from "@shoklan/pustaka-contracts";
import { describe, expect, it } from "vitest";
import {
  createServiceFetchHandler,
  startPustakaServiceServer,
} from "../server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVICE_SRC_DIR = path.resolve(__dirname, "..");

const TEST_SERVICE_TOKEN = "test-pustaka-service-secret-token";

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

describe("@pustaka/service — Stateless MDX Compiler Microservice", () => {
  const handler = createServiceFetchHandler({
    serviceToken: TEST_SERVICE_TOKEN,
  });

  async function postCompile(
    body: unknown,
    token: string | null = TEST_SERVICE_TOKEN
  ) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token !== null) {
      headers.Authorization = `Bearer ${token}`;
    }
    return handler(
      new Request("http://127.0.0.1:3003/v1/compile", {
        method: "POST",
        headers,
        body: typeof body === "string" ? body : JSON.stringify(body),
      })
    );
  }

  it("returns compiler metadata and renderer manifest hash on GET /v1/health", async () => {
    const res = await handler(
      new Request("http://127.0.0.1:3003/v1/health", { method: "GET" })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    const expectedManifest = createRendererManifest(ALLOWED_COMPONENTS);
    expect(json).toEqual({
      status: "ok",
      compilerVersion: AKSARA_COMPILER_VERSION,
      mdxCompilerVersion: MDX_COMPILER_VERSION,
      rendererManifestHash: expectedManifest.manifestHash,
      allowedComponents: [...ALLOWED_COMPONENTS],
    });
  });

  it("rejects missing or invalid Bearer tokens with 401 UNAUTHORIZED", async () => {
    const missingRes = await postCompile(
      {
        contentKey: "imat/biology/standard/notes/cell/membranes",
        locale: "en",
        rendererDomain: "materials",
        rawMdx: "## Hello",
      },
      null
    );
    expect(missingRes.status).toBe(401);
    const missingJson = (await missingRes.json()) as {
      ok: boolean;
      diagnostics: Array<{ code: string }>;
    };
    expect(missingJson.ok).toBe(false);
    expect(missingJson.diagnostics[0]?.code).toBe("UNAUTHORIZED");

    const wrongRes = await postCompile(
      {
        contentKey: "imat/biology/standard/notes/cell/membranes",
        locale: "en",
        rendererDomain: "materials",
        rawMdx: "## Hello",
      },
      "wrong-token"
    );
    expect(wrongRes.status).toBe(401);
  });

  it("rejects payloads exceeding 256 KiB with 413 PAYLOAD_TOO_LARGE", async () => {
    const oversizedRawMdx = "a".repeat(270_000);
    const res = await postCompile({
      contentKey: "imat/biology/standard/notes/cell/large",
      locale: "en",
      rendererDomain: "materials",
      rawMdx: oversizedRawMdx,
    });
    expect(res.status).toBe(413);
    const json = (await res.json()) as {
      ok: boolean;
      diagnostics: Array<{ code: string; field: string }>;
    };
    expect(json.ok).toBe(false);
    expect(json.diagnostics[0]?.code).toBe("PAYLOAD_TOO_LARGE");
    expect(json.diagnostics[0]?.field).toBe("body");
  });

  it("maps compiler security, component, metadata, byte-limit, choices, and syntax errors to 422", async () => {
    // 1. FORBIDDEN_IMPORT
    const importRes = await postCompile({
      contentKey: "imat/biology/standard/notes/cell/bad-import",
      locale: "en",
      rendererDomain: "materials",
      rawMdx: `import { Callout } from "pkg";\n\n## Test`,
    });
    expect(importRes.status).toBe(422);
    expect(((await importRes.json()) as any).diagnostics[0].code).toBe(
      "FORBIDDEN_IMPORT"
    );

    // 2. EXECUTABLE_POLICY_VIOLATION (eval)
    const evalRes = await postCompile({
      contentKey: "imat/biology/standard/notes/cell/bad-eval",
      locale: "en",
      rendererDomain: "materials",
      rawMdx: `{eval("1+1")}`,
    });
    expect(evalRes.status).toBe(422);
    expect(((await evalRes.json()) as any).diagnostics[0].code).toBe(
      "EXECUTABLE_POLICY_VIOLATION"
    );

    // 3. UNSUPPORTED_COMPONENT
    const compRes = await postCompile({
      contentKey: "imat/biology/standard/notes/cell/bad-comp",
      locale: "en",
      rendererDomain: "materials",
      rawMdx: `<UnknownWidget />`,
    });
    expect(compRes.status).toBe(422);
    expect(((await compRes.json()) as any).diagnostics[0].code).toBe(
      "UNSUPPORTED_COMPONENT"
    );

    // 4. INVALID_METADATA
    const metaRes = await postCompile({
      contentKey: "imat/biology/standard/notes/cell/bad-meta",
      locale: "en",
      rendererDomain: "materials",
      rawMdx: `export const metadata = { title: 1 + 2 };\n\n## Test`,
    });
    expect(metaRes.status).toBe(422);
    expect(((await metaRes.json()) as any).diagnostics[0].code).toBe(
      "INVALID_METADATA"
    );

    // 5. BYTE_LIMIT_EXCEEDED (>128 KiB rawMdx inside <256 KiB request body)
    const limitRes = await postCompile({
      contentKey: "imat/biology/standard/notes/cell/too-big",
      locale: "en",
      rendererDomain: "materials",
      rawMdx: "x".repeat(MAX_RAW_MDX_BYTES + 100),
    });
    expect(limitRes.status).toBe(422);
    const limitJson = (await limitRes.json()) as any;
    expect(limitJson.diagnostics[0].code).toBe("BYTE_LIMIT_EXCEEDED");
    expect(limitJson.byteMetrics.rawMdxBytes).toBe(MAX_RAW_MDX_BYTES + 100);

    // 6. INVALID_CHOICES (missing value: true)
    const choicesRes = await postCompile({
      contentKey: "imat/biology/standard/try-out/set-1/1",
      locale: "en",
      rendererDomain: "exercises",
      rawMdx: `Question text`,
      choices: {
        en: [
          { label: "Option A", value: false },
          { label: "Option B", value: false },
        ],
      },
    });
    expect(choicesRes.status).toBe(422);
    expect(((await choicesRes.json()) as any).diagnostics[0].code).toBe(
      "INVALID_CHOICES"
    );

    // 7. MDX_SYNTAX_ERROR
    const syntaxRes = await postCompile({
      contentKey: "imat/biology/standard/notes/cell/bad-syntax",
      locale: "en",
      rendererDomain: "materials",
      rawMdx: `<Callout>unclosed tag`,
    });
    expect(syntaxRes.status).toBe(422);
    expect(((await syntaxRes.json()) as any).diagnostics[0].code).toBe(
      "MDX_SYNTAX_ERROR"
    );
  });

  it("compiles valid note and exercise MDX payloads with 200 OK", async () => {
    const noteRes = await postCompile({
      contentKey: "igcse/biology/cie/notes/cells/membranes",
      locale: "en",
      rendererDomain: "materials",
      compiledAt: 1700000000000,
      rawMdx: `export const metadata = { title: "Membranes", subject: "Cells" };

## Phospholipid Bilayer

Water <InlineMath math="H_2O" /> moves across membranes.

<Callout type="tip">Key point</Callout>
`,
    });
    expect(noteRes.status).toBe(200);
    const noteJson = (await noteRes.json()) as any;
    expect(noteJson.ok).toBe(true);
    expect(noteJson.sourceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(noteJson.answerSourceHash).toBeNull();
    expect(noteJson.answerContentTree).toBeNull();
    expect(noteJson.contentTree.$node).toBe("element");
    expect(noteJson.metadata).toEqual({ title: "Membranes", subject: "Cells" });
    expect(noteJson.headings).toHaveLength(1);
    expect(noteJson.requiredComponents).toEqual(["Callout", "InlineMath"]);
    expect(noteJson.byteMetrics).toEqual({
      rawMdxBytes: expect.any(Number),
      maxRawMdxBytes: MAX_RAW_MDX_BYTES,
      contentTreeBytes: expect.any(Number),
      maxContentTreeBytes: MAX_CONTENT_TREE_BYTES,
      plainTextBytes: expect.any(Number),
      maxPlainTextBytes: MAX_PLAIN_TEXT_BYTES,
    });
    expect(noteJson.diagnostics).toEqual([]);

    const exRes = await postCompile({
      contentKey: "imat/biology/standard/try-out/set-1/1",
      locale: "en",
      rendererDomain: "exercises",
      rawMdx: `What is the powerhouse of the cell?`,
      answerRawMdx: `Mitochondria produce ATP via <InlineMath math="\\Delta G" />.`,
      choices: {
        en: [
          { label: "Mitochondria", value: true },
          { label: "Ribosome", value: false },
        ],
      },
    });
    expect(exRes.status).toBe(200);
    const exJson = (await exRes.json()) as any;
    expect(exJson.ok).toBe(true);
    expect(exJson.answerSourceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(exJson.answerContentTree.$node).toBe("element");
    expect(exJson.requiredComponents).toEqual(["InlineMath"]);
  });

  it("serves /v1/health and /v1/compile over node:http", async () => {
    const running = await startPustakaServiceServer({
      port: 0,
      serviceToken: TEST_SERVICE_TOKEN,
    });
    try {
      const healthRes = await fetch(`http://127.0.0.1:${running.port}/v1/health`);
      expect(healthRes.status).toBe(200);

      const compileRes = await fetch(
        `http://127.0.0.1:${running.port}/v1/compile`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${TEST_SERVICE_TOKEN}`,
          },
          body: JSON.stringify({
            contentKey: "imat/biology/standard/notes/cell/http-test",
            locale: "en",
            rendererDomain: "materials",
            rawMdx: "## Over HTTP\n\nWorks cleanly.",
          }),
        }
      );
      expect(compileRes.status).toBe(200);
      const body = (await compileRes.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
    } finally {
      await running.close();
    }
  });

  it("contains zero references to signing or publication secret env vars in apps/service/src", () => {
    const forbiddenSigningKey = ["CONTENT_SIGNING", "PRIVATE_KEY"].join("_");
    const forbiddenPubToken = ["CONTENT_PUBLICATION", "TOKEN"].join("_");
    const files = walkFiles(SERVICE_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toContain(forbiddenSigningKey);
      expect(content).not.toContain(forbiddenPubToken);
    }
  });
});
