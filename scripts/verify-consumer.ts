import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const CONTRACTS_DIR = path.join(ROOT_DIR, "packages", "contracts");

const bunBin = process.execPath;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pustaka-consumer-"));

try {
  console.log("[verify:consumer] Packing @pustaka/contracts...");
  const packOut = execFileSync(
    bunBin,
    ["pm", "pack", "--destination", tempDir],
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
          "@pustaka/contracts": `file:${tarballPath}`,
        },
      },
      null,
      2
    )
  );

  execFileSync(bunBin, ["install", "--ignore-scripts"], {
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
} from "@pustaka/contracts";

const keys = generateContentKeyPair("consumer_verify_v1");
const rawMdx = "## Hello\\n";
const tree = { $node: "element", name: "fragment", props: {}, children: [] };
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
console.log("[ok] Isolated consumer verified @pustaka/contracts exports and crypto pipeline.");
`;
  fs.writeFileSync(path.join(consumerDir, "smoke.ts"), smokeScript);
  execFileSync(bunBin, ["smoke.ts"], { cwd: consumerDir, stdio: "inherit" });
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
