import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { compilePustakaCorpus, resolveQualificationsDir } from "@pustaka/corpus";
import {
  ACTIVE_SIGNING_KEY_ID,
  ALLOWED_COMPONENTS,
  createRendererManifest,
  derivePublicKeyPem,
  generateContentKeyPair,
  generateReleaseId,
  type ReleaseManifest,
  signReleaseManifest,
} from "@shoklan/pustaka-contracts";

interface CliArgs {
  qualificationsDir?: string;
  outPath: string;
  compiledAt?: number;
  keyId?: string;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let qualificationsDir: string | undefined;
  let outPath: string | undefined;
  let compiledAt: number | undefined;
  let keyId: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--qualifications-dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("--qualifications-dir requires a directory path");
      qualificationsDir = path.resolve(value);
      i += 1;
    } else if (arg === "--out") {
      const value = argv[i + 1];
      if (!value) throw new Error("--out requires a file path");
      outPath = path.resolve(value);
      i += 1;
    } else if (arg === "--compiled-at") {
      const value = argv[i + 1];
      if (!value || !Number.isFinite(Number(value))) {
        throw new Error("--compiled-at requires a numeric millisecond timestamp");
      }
      compiledAt = Math.trunc(Number(value));
      i += 1;
    } else if (arg === "--key-id") {
      const value = argv[i + 1];
      if (!value) throw new Error("--key-id requires a key identifier");
      keyId = value;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!outPath) {
    throw new Error(
      "Usage: compile-corpus-json.ts --qualifications-dir <dir> --out <jsonFile> [--compiled-at <ms>] [--key-id <id>]"
    );
  }

  return { qualificationsDir, outPath, compiledAt, keyId };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const qualificationsDir = resolveQualificationsDir(args.qualificationsDir);
  if (args.qualificationsDir && !fs.existsSync(args.qualificationsDir)) {
    throw new Error(`Qualifications directory does not exist: ${args.qualificationsDir}`);
  }

  const keyId =
    args.keyId ?? process.env.CONTENT_SIGNING_KEY_ID ?? ACTIVE_SIGNING_KEY_ID;
  const envPrivateKey = process.env.TEST_SIGNING_PRIVATE_KEY?.trim();

  let privateKey: string;
  let publicKey: string;
  if (envPrivateKey) {
    privateKey = envPrivateKey;
    publicKey = derivePublicKeyPem(privateKey);
  } else {
    const generated = generateContentKeyPair(keyId);
    privateKey = generated.privateKey;
    publicKey = generated.publicKey;
  }

  const bundle = await compilePustakaCorpus({
    qualificationsDir,
    privateKey,
    keyId,
    silent: true,
    compiledAt: args.compiledAt,
  });

  const releaseId = generateReleaseId();
  const sortedHashes = bundle.stagedArtifacts.map((a) => a.artifactHash).sort();
  const manifestHash = createHash("sha256")
    .update(JSON.stringify(sortedHashes), "utf8")
    .digest("hex");
  const expectedRenderer = createRendererManifest(ALLOWED_COMPONENTS);

  const releaseManifest: ReleaseManifest = {
    releaseId,
    manifestHash,
    baseReleaseId: null,
    sourceRevision: "working-tree",
    status: "staged",
    sequence: 0,
    itemCount: bundle.stagedCatalogItems.length,
    locales: ["en"],
    rendererManifestHash: expectedRenderer.manifestHash,
    createdAt: args.compiledAt ?? Date.now(),
  };

  const signedRelease = signReleaseManifest(releaseManifest, privateKey, keyId);

  const output = {
    keyId,
    publicKey,
    stagedArtifacts: bundle.stagedArtifacts,
    stagedCatalogItems: bundle.stagedCatalogItems,
    signedRelease,
    expectedRenderer,
    stats: bundle.stats,
  };

  fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
  fs.writeFileSync(args.outPath, JSON.stringify(output, null, 2), "utf8");
}

await main();
