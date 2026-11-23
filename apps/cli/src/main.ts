#!/usr/bin/env bun
import {
  executeAksaraAbort,
  executeAksaraAccept,
  executeAksaraPublish,
  executeAksaraRecover,
  executeAksaraStatus,
} from "../../../packages/publisher/src";

function parseArgs(argv: readonly string[]) {
  const first = argv[0];
  const isCommand =
    first !== undefined &&
    !first.startsWith("-") &&
    [
      "release",
      "publish",
      "status",
      "recover",
      "rollback",
      "accept",
      "abort",
      "check",
      "cleanup",
      "parity",
      "dev",
    ].includes(first);

  const command = isCommand ? first : "release";
  const rest = isCommand ? argv.slice(1) : argv;

  let batchSize = 30;
  const batchIdx = rest.indexOf("--batch-size");
  if (batchIdx !== -1 && rest[batchIdx + 1]) {
    const parsed = Number.parseInt(rest[batchIdx + 1]!, 10);
    if (!Number.isNaN(parsed) && parsed > 0 && parsed <= 50) {
      batchSize = parsed;
    }
  }

  const releaseIdx =
    rest.indexOf("--release-id") !== -1
      ? rest.indexOf("--release-id")
      : rest.indexOf("--release");
  const releaseId =
    releaseIdx !== -1 && rest[releaseIdx + 1]
      ? rest[releaseIdx + 1]
      : undefined;

  const recoveryIdx = rest.indexOf("--recovery-id");
  const recoveryId =
    recoveryIdx !== -1 && rest[recoveryIdx + 1]
      ? rest[recoveryIdx + 1]
      : undefined;

  const targetIdx = rest.indexOf("--target");
  const targetReleaseId =
    targetIdx !== -1 && rest[targetIdx + 1]
      ? rest[targetIdx + 1]
      : releaseId;

  return {
    command,
    dryRun: command === "check" || rest.includes("--dry-run"),
    verifyOnly: rest.includes("--verify-only"),
    prod: rest.includes("--prod") || targetReleaseId === "production",
    batchSize,
    releaseId,
    recoveryId,
    targetReleaseId,
  };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));

  switch (parsed.command) {
    case "status":
    case "parity":
      await executeAksaraStatus(parsed.prod);
      break;
    case "recover":
    case "rollback":
      await executeAksaraRecover({
        prod: parsed.prod,
        targetReleaseId:
          parsed.targetReleaseId === "production" ||
          parsed.targetReleaseId === "development"
            ? undefined
            : parsed.targetReleaseId,
      });
      break;
    case "accept":
      await executeAksaraAccept({
        prod: parsed.prod,
        releaseId: parsed.releaseId,
        recoveryId: parsed.recoveryId,
      });
      break;
    case "abort":
    case "cleanup":
      await executeAksaraAbort({
        prod: parsed.prod,
        releaseId: parsed.releaseId,
      });
      break;
    case "check":
    case "release":
    case "publish":
    case "dev":
    default:
      await executeAksaraPublish({
        dryRun: parsed.dryRun,
        verifyOnly: parsed.verifyOnly,
        prod: parsed.prod,
        batchSize: parsed.batchSize,
        releaseId: parsed.releaseId,
        recoveryId: parsed.recoveryId,
      });
      break;
  }
}

main().catch((err) => {
  console.error("\n❌ Aksara CLI error:", err);
  process.exit(1);
});
