import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_COMPONENTS,
  computeRendererManifestHash,
} from "../../compiler/src";
import {
  generateContentKeyPair,
  getDeterministicSigningKeyPair,
  generateReleaseId,
  verifySignedArtifact,
} from "../../contracts/src";
import { compileAksaraCorpus, resolveImatCorpusDir } from "../../corpus/src";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../../../..");

export interface PublishOptions {
  dryRun: boolean;
  verifyOnly: boolean;
  prod: boolean;
  batchSize: number;
  releaseId?: string;
  recoveryId?: string;
  targetReleaseId?: string;
}

export function loadWorkspaceEnv(rootDir = ROOT_DIR): void {
  const siblingSmeClone = path.resolve(rootDir, "../smeclone");
  const envFiles = [
    path.resolve(rootDir, ".env.local"),
    path.resolve(rootDir, ".env"),
    path.resolve(siblingSmeClone, ".env.local"),
    path.resolve(siblingSmeClone, ".env"),
    path.resolve(siblingSmeClone, "apps/web/.env.local"),
    path.resolve(siblingSmeClone, "apps/web/.env"),
  ];
  for (const envPath of envFiles) {
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf8");
      const regex = /^([A-Za-z0-9_]+)=(?:"([^"]*)"|'([^']*)'|([^#\r\n]+))/gm;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(content)) !== null) {
        const key = match[1];
        const val = match[2] ?? match[3] ?? match[4]?.trim() ?? "";
        if (key && !process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
}

export interface ConvexConfig {
  url: string;
  accessToken?: string;
}

export function getConvexConfig(isProd: boolean): ConvexConfig | null {
  const url = isProd
    ? process.env.CONVEX_PROD_URL ||
      process.env.CONVEX_URL ||
      process.env.NEXT_PUBLIC_CONVEX_URL
    : process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || "https://tough-kudu-330.convex.cloud";

  if (!url) return null;

  let accessToken = process.env.CONVEX_AUTH_TOKEN;
  if (!accessToken) {
    const homeDir = process.env.HOME || process.env.USERPROFILE || "";
    const homeConfig = path.join(homeDir, ".convex", "config.json");
    if (fs.existsSync(homeConfig)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(homeConfig, "utf8"));
        accessToken = parsed.accessToken;
      } catch {
        // ignore
      }
    }
  }

  return { url, accessToken };
}

export async function runConvexMutation(
  config: ConvexConfig,
  functionPath: string,
  args: Record<string, unknown>
): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.accessToken) {
    headers.Authorization = `Convex ${config.accessToken}`;
  }

  const response = await fetch(`${config.url}/api/mutation`, {
    method: "POST",
    headers,
    body: JSON.stringify({ path: functionPath, args, format: "json" }),
  });

  const json = (await response.json()) as any;
  if (json.status !== "success") {
    throw new Error(
      `Convex mutation '${functionPath}' failed: ${json.errorMessage || JSON.stringify(json)}`
    );
  }
  return json.value;
}

export async function runConvexQuery(
  config: ConvexConfig,
  functionPath: string,
  args: Record<string, unknown> = {}
): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.accessToken) {
    headers.Authorization = `Convex ${config.accessToken}`;
  }

  const response = await fetch(`${config.url}/api/query`, {
    method: "POST",
    headers,
    body: JSON.stringify({ path: functionPath, args, format: "json" }),
  });

  const json = (await response.json()) as any;
  if (json.status !== "success") {
    throw new Error(
      `Convex query '${functionPath}' failed: ${json.errorMessage || JSON.stringify(json)}`
    );
  }
  return json.value;
}

export async function dispatchCacheInvalidation(
  releaseId: string,
  isProd: boolean
): Promise<void> {
  const siteUrl = isProd
    ? process.env.SITE_URL || process.env.NEXT_PUBLIC_APP_URL
    : process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  const token = process.env.CONTENT_RUNTIME_TOKEN;
  if (!siteUrl || !token) {
    console.log(
      "â„¹ï¸  Cache invalidation webhook skipped (SITE_URL or CONTENT_RUNTIME_TOKEN not set)."
    );
    return;
  }

  try {
    const endpoint = `${siteUrl.replace(/\/+$/, "")}/api/internal/content/cache`;
    console.log(`ðŸ“¡ Dispatched cache invalidation to ${endpoint}...`);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ releaseId, scope: "all" }),
    });

    if (res.ok) {
      console.log("âœ“ Next.js cache successfully invalidated.");
    } else {
      console.log(
        `âš ï¸  Cache invalidation returned status ${res.status}: ${await res.text()}`
      );
    }
  } catch (err) {
    console.log(
      `âš ï¸  Failed to reach cache invalidation endpoint: ${(err as Error).message}`
    );
  }
}

/**
 * Executes the Aksara publication pipeline:
 * 1. Compiles authored MDX into signed `content-tree` artifacts
 * 2. Verifies 100% of cryptographic Ed25519 signatures locally
 * 3. Stages candidate release header, content-addressed artifacts, and catalog items
 * 4. Runs Convex verification proof gate (`verifyReleaseProof`)
 * 5. Atomically activates candidate release and retains recovery inverse (`activateRelease`)
 * 6. Dispatches Next.js Cache Components invalidation
 */
export async function executeAksaraPublish(
  options: PublishOptions
): Promise<void> {
  const startTime = Date.now();
  loadWorkspaceEnv();
  const imatDir = resolveImatCorpusDir();

  console.log("===============================================================");
  console.log("      Aksara (SME Clone) - Content Publication Pipeline        ");
  console.log("      Signed content-tree & Recoverable Release Standard       ");
  console.log("===============================================================");
  console.log(`Corpus Directory: ${imatDir}`);
  console.log(`Dry Run: ${options.dryRun ? "YES" : "NO"}`);
  console.log(`Environment: ${options.prod ? "PRODUCTION" : "DEVELOPMENT"}`);
  console.log(`Batch Size: ${options.batchSize}`);

  let privateKey = process.env.CONTENT_SIGNING_PRIVATE_KEY;
  let publicKey = process.env.CONTENT_SIGNING_PUBLIC_KEY;
  if (!privateKey || !publicKey) {
    console.log(
      "âš ï¸  CONTENT_SIGNING_PRIVATE_KEY or CONTENT_SIGNING_PUBLIC_KEY not set in environment. Generating publication Ed25519 key pair..."
    );
    const keyPair = getDeterministicSigningKeyPair();
    privateKey = keyPair.privateKey;
    publicKey = keyPair.publicKey;
  }

  const { stagedArtifacts, stagedCatalogItems } = await compileAksaraCorpus({
    imatDir,
    privateKey,
    keyId: "imat_pub_v1",
  });

  console.log(
    "\nðŸ”’ Verifying domain-separated Ed25519 signatures for all staged content-tree artifacts..."
  );
  let verifiedCount = 0;
  for (const art of stagedArtifacts) {
    const res = verifySignedArtifact(art.signedArtifact, publicKey);
    if (!res.success) {
      throw new Error(
        `Artifact verification failed for ${art.signedArtifact.payload.contentKey}: ${res.error}`
      );
    }
    verifiedCount++;
  }
  console.log(
    `âœ“ 100% of ${verifiedCount} unique content-tree artifacts passed Ed25519 signature checks.`
  );

  const releaseId = options.releaseId ?? generateReleaseId();
  const sortedHashes = stagedArtifacts.map((a) => a.artifactHash).sort();
  const manifestHash = createHash("sha256")
    .update(JSON.stringify(sortedHashes))
    .digest("hex");
  const rendererManifestHash = computeRendererManifestHash(ALLOWED_COMPONENTS);

  console.log("\nðŸ“¦ Generated Aksara Release Envelope:");
  console.log(`- Release ID: ${releaseId}`);
  console.log(`- Artifact Format: content-tree`);
  console.log(`- Total Catalog Items: ${stagedCatalogItems.length}`);
  console.log(
    `- Unique Content-Addressed Artifacts: ${stagedArtifacts.length}`
  );
  console.log(`- Manifest Digest: ${manifestHash.slice(0, 16)}...`);
  console.log(
    `- Renderer Manifest Digest: ${rendererManifestHash.slice(0, 16)}...`
  );
  console.log(`- Active Locales: ["en"]`);

  if (options.dryRun) {
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`\nðŸŽ‰ Aksara dry run completed successfully in ${duration}s!`);
    console.log("No remote database mutations were executed.");
    return;
  }

  const convexConfig = getConvexConfig(options.prod);
  if (!convexConfig) {
    console.log(
      "\nâš ï¸  Convex URL not configured (CONVEX_URL / NEXT_PUBLIC_CONVEX_URL missing)."
    );
    console.log(
      "To run against a live Convex database, add CONVEX_URL to .env.local or run with --dry-run."
    );
    return;
  }

  console.log(`\nðŸ“¡ Connecting to Convex at ${convexConfig.url}...`);

  let baseReleaseId: string | null = null;
  try {
    const activeData = await runConvexQuery(
      convexConfig,
      "contentRelease/queries:getActiveRelease"
    );
    baseReleaseId = activeData?.head?.activeReleaseId ?? null;
    console.log(
      `- Current Active Release Base: ${baseReleaseId ?? "(none - genesis release)"}`
    );
  } catch (err) {
    console.log(
      `- Notice: No previous active release found (${(err as Error).message}).`
    );
  }

  console.log("Staging candidate release header...");
  await runConvexMutation(
    convexConfig,
    "contentRelease/mutations/stage:stageRelease",
    {
      releaseId,
      manifestHash,
      baseReleaseId,
      itemCount: stagedCatalogItems.length,
      locales: ["en"],
      rendererManifestHash,
    }
  );

  console.log(
    `Staging ${stagedArtifacts.length} content-tree artifacts in batches of ${options.batchSize}...`
  );
  for (let i = 0; i < stagedArtifacts.length; i += options.batchSize) {
    const chunk = stagedArtifacts.slice(i, i + options.batchSize).map((a) => ({
      artifactHash: a.artifactHash,
      artifactJson: a.artifactJson,
    }));
    await runConvexMutation(
      convexConfig,
      "contentRelease/mutations/stage:stageArtifactsBatch",
      { artifacts: chunk }
    );
    process.stdout.write(
      `\r- Artifacts staged: ${Math.min(i + options.batchSize, stagedArtifacts.length)} / ${stagedArtifacts.length}`
    );
  }
  console.log("");

  console.log(
    `Staging ${stagedCatalogItems.length} catalog items in batches of ${options.batchSize}...`
  );
  for (let i = 0; i < stagedCatalogItems.length; i += options.batchSize) {
    const chunk = stagedCatalogItems
      .slice(i, i + options.batchSize)
      .map((item) => ({
        contentKey: item.contentKey,
        locale: item.locale,
        publicPath: item.publicPath,
        kind: item.kind,
        curriculum: item.curriculum,
        subject: item.subject,
        examBoard: item.examBoard,
        mode: item.mode,
        title: item.title,
        description: item.description,
        chapterTitle: item.chapterTitle,
        headingsJson: JSON.stringify(item.headings),
        artifactHash: item.artifactHash,
        choicesJson: item.choices ? JSON.stringify(item.choices) : undefined,
        questionCount: item.questionCount,
        order: item.order,
        parentPath: item.parentPath,
      }));
    await runConvexMutation(
      convexConfig,
      "contentRelease/mutations/stage:stageCatalogBatch",
      { releaseId, items: chunk }
    );
    process.stdout.write(
      `\r- Catalog items staged: ${Math.min(i + options.batchSize, stagedCatalogItems.length)} / ${stagedCatalogItems.length}`
    );
  }
  console.log("");

  console.log("ðŸ›¡ï¸  Executing Convex verification proof mutation...");
  const verifyRes = await runConvexMutation(
    convexConfig,
    "contentRelease/mutations/verify:verifyReleaseProof",
    {
      releaseId,
      supportedComponents: ALLOWED_COMPONENTS as unknown as string[],
      rendererManifestHash,
    }
  );
  console.log(
    `âœ“ Verification passed! Verified items: ${verifyRes.verifiedItems}, release status: 'verified'.`
  );

  if (options.verifyOnly) {
    console.log("Stopping after verification as requested (--verify-only).");
    return;
  }

  console.log("ðŸš€ Activating verified release in contentHeads...");
  const actRes = await runConvexMutation(
    convexConfig,
    "contentRelease/mutations/activate:activateRelease",
    { releaseId }
  );

  await dispatchCacheInvalidation(releaseId, options.prod);

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log("\n===============================================================");
  console.log(`âœ… Aksara Release Published & Activated in ${duration}s!`);
  console.log(`- Active Release ID: ${actRes.releaseId}`);
  console.log(
    `- Retained Inverse Recovery ID: ${actRes.previousReleaseId ?? "(none)"}`
  );
  console.log(`- Sequence: ${actRes.sequence}`);
  console.log("===============================================================");
}

/**
 * Read-only Aksara `status` command inspecting `active`, `candidate`, and `recovery` release slots.
 */
export async function executeAksaraStatus(isProd: boolean): Promise<void> {
  loadWorkspaceEnv();
  const convexConfig = getConvexConfig(isProd);
  if (!convexConfig) {
    console.log("â„¹ï¸  Convex URL not configured in environment.");
    return;
  }

  const statusData = await runConvexQuery(
    convexConfig,
    "contentRelease/queries:getActiveRelease"
  );

  console.log("===============================================================");
  console.log("      Aksara (SME Clone) - Authoritative Release Status        ");
  console.log("===============================================================");
  if (!statusData || !statusData.head) {
    console.log("Active Slot:    (empty)");
    console.log("Candidate Slot: (empty)");
    console.log("Recovery Slot:  (empty)");
    return;
  }

  console.log(`Active Slot:    ${statusData.head.activeReleaseId}`);
  console.log(
    `Candidate Slot: ${statusData.head.candidateReleaseId ?? "(none)"}`
  );
  console.log(
    `Recovery Slot:  ${statusData.head.recoveryReleaseId ?? statusData.head.previousReleaseId ?? "(none)"}`
  );
  console.log(`Sequence:       ${statusData.head.sequence}`);
  if (statusData.release) {
    console.log(`Status:         ${statusData.release.status}`);
    console.log(`Item Count:     ${statusData.release.itemCount}`);
    console.log(`Locales:        ${JSON.stringify(statusData.release.locales)}`);
    console.log(
      `Manifest Hash:  ${statusData.release.manifestHash.slice(0, 16)}...`
    );
  }
}

/**
 * Forward recovery (`recover` / `rollback`) activating the retained recovery inverse release.
 */
export async function executeAksaraRecover(options: {
  prod: boolean;
  targetReleaseId?: string;
}): Promise<void> {
  const startTime = Date.now();
  loadWorkspaceEnv();

  console.log("===============================================================");
  console.log("      Aksara (SME Clone) - Forward Recovery Utility            ");
  console.log("      Sub-Second Pointer Reversal (Nakafa ADR 0002)            ");
  console.log("===============================================================");
  console.log(`Environment: ${options.prod ? "PRODUCTION" : "DEVELOPMENT"}`);
  if (options.targetReleaseId) {
    console.log(`Target Explicit Release ID: ${options.targetReleaseId}`);
  }

  const convexConfig = getConvexConfig(options.prod);
  if (!convexConfig) {
    throw new Error(
      "Convex URL not found in environment (CONVEX_URL or NEXT_PUBLIC_CONVEX_URL)."
    );
  }

  const activeData = await runConvexQuery(
    convexConfig,
    "contentRelease/queries:getActiveRelease"
  );

  if (!activeData?.head?.activeReleaseId) {
    throw new Error("No active content release found in Convex.");
  }

  const currentReleaseId = activeData.head.activeReleaseId;
  const previousReleaseId =
    activeData.head.recoveryReleaseId ?? activeData.head.previousReleaseId;

  console.log(`- Current Active Release: ${currentReleaseId}`);
  console.log(`- Retained Recovery Release: ${previousReleaseId ?? "none"}`);

  if (!options.targetReleaseId && !previousReleaseId) {
    throw new Error(
      "Cannot recover: No retained recovery release recorded in contentHeads."
    );
  }

  console.log("\nâš¡ Triggering atomic forward recovery mutation...");
  const rollbackRes = await runConvexMutation(
    convexConfig,
    "contentRelease/mutations/rollback:rollbackActiveRelease",
    { targetReleaseId: options.targetReleaseId }
  );

  await dispatchCacheInvalidation(rollbackRes.activeReleaseId, options.prod);

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log("\n===============================================================");
  console.log(`âœ… Forward Recovery Successful in ${duration}s!`);
  console.log(`- New Active Release: ${rollbackRes.activeReleaseId}`);
  console.log(
    `- Retained Inverse (can re-activate): ${rollbackRes.rolledBackFrom}`
  );
  console.log(`- Sequence: ${rollbackRes.sequence}`);
  console.log("===============================================================");
}

/**
 * Explicit healthy release acceptance (`accept`), clearing the retained recovery slot.
 */
export async function executeAksaraAccept(options: {
  prod: boolean;
  releaseId?: string;
  recoveryId?: string;
}): Promise<void> {
  loadWorkspaceEnv();
  const convexConfig = getConvexConfig(options.prod);
  if (!convexConfig) {
    throw new Error("Convex URL not configured.");
  }

  const res = await runConvexMutation(
    convexConfig,
    "contentRelease/mutations/activate:acceptActiveRelease",
    {
      releaseId: options.releaseId,
      recoveryId: options.recoveryId,
    }
  );
  console.log(
    `âœ“ Accepted active release '${res.activeReleaseId}' (cleared retained recovery '${res.clearedRecoveryId ?? "none"}').`
  );
}

/**
 * Aborts an unactivated staged candidate release (`abort`).
 */
export async function executeAksaraAbort(options: {
  prod: boolean;
  releaseId?: string;
}): Promise<void> {
  loadWorkspaceEnv();
  const convexConfig = getConvexConfig(options.prod);
  if (!convexConfig) {
    throw new Error("Convex URL not configured.");
  }

  const res = await runConvexMutation(
    convexConfig,
    "contentRelease/mutations/activate:abortCandidateRelease",
    {
      releaseId: options.releaseId,
    }
  );
  console.log(`âœ“ Aborted candidate release '${res.abortedReleaseId}'.`);
}

