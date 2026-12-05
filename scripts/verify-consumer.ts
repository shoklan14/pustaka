import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const CONTRACTS_DIR = path.join(ROOT_DIR, "packages", "contracts");
const TSC_BIN = path.join(ROOT_DIR, "node_modules", ".bin", "tsc");

function parseOutputArg(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--output") {
      const value = argv[index + 1];
      if (!value) {
        throw new Error("--output requires a destination file path");
      }
      return path.resolve(value);
    }
  }
  return undefined;
}

const outputPath = parseOutputArg(process.argv.slice(2));
const bunBin = process.execPath;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pustaka-consumer-"));

try {
  console.log("[verify:consumer] Building @shoklan14/pustaka-contracts...");
  execFileSync(bunBin, ["run", "build"], {
    cwd: CONTRACTS_DIR,
    stdio: "inherit",
  });

  // Audit universal (browser/edge/Convex-safe) exports for zero Node built-ins.
  for (const universalFile of ["dist/tree.js", "dist/corpus.js"]) {
    const built = fs.readFileSync(path.join(CONTRACTS_DIR, universalFile), "utf8");
    if (/\bfrom\s+["']node:/.test(built) || /\bimport\s+["']node:/.test(built)) {
      throw new Error(
        `Universal export ${universalFile} must not import Node built-ins.`
      );
    }
  }

  console.log("[verify:consumer] Packing @shoklan14/pustaka-contracts...");
  const packOut = execFileSync(
    bunBin,
    ["pm", "pack", "--ignore-scripts", "--destination", tempDir],
    {
      cwd: CONTRACTS_DIR,
      encoding: "utf8",
    }
  );
  const tgzFile = fs
    .readdirSync(tempDir)
    .find((file) => file.endsWith(".tgz"));
  if (!tgzFile) {
    throw new Error(`Expected packed tarball in ${tempDir}, output:\n${packOut}`);
  }
  const tarballPath = path.join(tempDir, tgzFile);
  console.log(`[verify:consumer] Packed archive: ${tgzFile}`);

  const archiveEntries = execFileSync("tar", ["-tzf", tarballPath], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean);

  const rawTsEntries = archiveEntries.filter(
    (entry) => entry.endsWith(".ts") && !entry.endsWith(".d.ts")
  );
  if (rawTsEntries.length > 0) {
    throw new Error(
      `Packed archive must not ship raw TypeScript source files: ${rawTsEntries.join(", ")}`
    );
  }
  if (!archiveEntries.includes("package/dist/index.js")) {
    throw new Error(
      `Packed archive missing compiled dist/index.js; entries:\n${archiveEntries.join("\n")}`
    );
  }

  const consumerDir = path.join(tempDir, "consumer");
  fs.mkdirSync(consumerDir, { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, "package.json"),
    JSON.stringify(
      {
        name: "pustaka-consumer-verify",
        private: true,
        type: "module",
        dependencies: {
          "@shoklan14/pustaka-contracts": `file:${tarballPath}`,
        },
      },
      null,
      2
    )
  );

  execFileSync(bunBin, ["install", "--production", "--ignore-scripts"], {
    cwd: consumerDir,
    stdio: "inherit",
  });

  const smokeScript = `
import {
  ALLOWED_COMPONENTS,
  createRendererManifest,
  generateContentKeyPair,
  canonicalizeContentTree,
  computeSourceHash,
  computeArtifactHash,
  AKSARA_COMPILER_VERSION,
  MDX_COMPILER_VERSION,
  signArtifact,
  verifySignedArtifact,
} from "@shoklan14/pustaka-contracts";
import { ContentCacheRequestSchema } from "@shoklan14/pustaka-contracts/contracts";
import { ExercisesChoicesSchema } from "@shoklan14/pustaka-contracts/corpus";
import { resolveTrustedPublicKey } from "@shoklan14/pustaka-contracts/crypto";
import { computeRendererManifestHash } from "@shoklan14/pustaka-contracts/renderer";
import { isContentTreeElement } from "@shoklan14/pustaka-contracts/tree";

const keys = generateContentKeyPair("consumer_verify_v1");
const rawMdx = "## Hello\\n";
const tree = { $node: "element", name: "fragment", props: {}, children: [] };
if (!isContentTreeElement(tree)) {
  throw new Error("Expected valid ContentTreeElement");
}
const body = {
  contentKey: "imat/verify/consumer",
  locale: "en",
  contentTree: tree,
  format: "content-tree",
  plainText: "Hello",
  rawMdx,
  sourceHash: computeSourceHash(rawMdx),
  compilerVersion: AKSARA_COMPILER_VERSION,
  mdxCompilerVersion: MDX_COMPILER_VERSION,
  compilerConfigHash: "a".repeat(64),
  rendererDomain: "materials",
  requiredComponents: [],
  compiledAt: Date.now(),
};
const payload = { ...body, artifactHash: computeArtifactHash(body) };
const signed = signArtifact(payload, keys.privateKey, keys.keyId);
const verified = verifySignedArtifact(signed, keys.publicKey);
if (!verified.success) {
  throw new Error("Consumer verification failed: " + verified.error);
}
if (canonicalizeContentTree(tree).length === 0) {
  throw new Error("Empty canonical content tree");
}
if (createRendererManifest(ALLOWED_COMPONENTS).components.length === 0) {
  throw new Error("Empty renderer manifest");
}
if (computeRendererManifestHash(ALLOWED_COMPONENTS).length !== 64) {
  throw new Error("Unexpected renderer manifest hash length");
}
if (!ContentCacheRequestSchema || !ExercisesChoicesSchema || typeof resolveTrustedPublicKey !== "function") {
  throw new Error("Subpath exports failed to load");
}
console.log("[ok] Isolated Node ESM consumer verified @shoklan14/pustaka-contracts exports and crypto pipeline.");
`;
  fs.writeFileSync(path.join(consumerDir, "smoke.mjs"), smokeScript);
  execFileSync("node", ["smoke.mjs"], { cwd: consumerDir, stdio: "inherit" });

  // Verify TypeScript declaration resolution against the installed dist/*.d.ts files.
  fs.writeFileSync(
    path.join(consumerDir, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ["types.ts"],
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(consumerDir, "types.ts"),
    `import type { SignedArtifact } from "@shoklan14/pustaka-contracts/contracts";
import type { ExercisesChoices, MaterialList } from "@shoklan14/pustaka-contracts/corpus";
import { verifySignedArtifact } from "@shoklan14/pustaka-contracts/crypto";
import type { RendererManifest } from "@shoklan14/pustaka-contracts/renderer";
import type { ContentTreeElement } from "@shoklan14/pustaka-contracts/tree";
import { ALLOWED_COMPONENTS } from "@shoklan14/pustaka-contracts";

export type Check = {
  artifact: SignedArtifact;
  choices: ExercisesChoices;
  list: MaterialList;
  manifest: RendererManifest;
  tree: ContentTreeElement;
  components: typeof ALLOWED_COMPONENTS;
  verify: typeof verifySignedArtifact;
};
`
  );
  execFileSync(TSC_BIN, ["-p", path.join(consumerDir, "tsconfig.json")], {
    cwd: consumerDir,
    stdio: "inherit",
  });
  console.log("[ok] Isolated TypeScript consumer verified @shoklan14/pustaka-contracts declarations.");

  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.copyFileSync(tarballPath, outputPath);
    console.log(`[verify:consumer] Preserved verified archive at ${outputPath}`);
  }
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
