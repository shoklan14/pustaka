import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";
import {
  type ArtifactPayload,
  ArtifactPayloadSchema,
  MAX_CANONICAL_PAYLOAD_BYTES,
  MAX_CONTENT_TREE_BYTES,
  MAX_PLAIN_TEXT_BYTES,
  MAX_RAW_MDX_BYTES,
  MAX_SIGNED_ARTIFACT_BYTES,
  type ReleaseManifest,
  ReleaseManifestSchema,
  type SignedArtifact,
  SignedArtifactSchema,
  type SignedContentRelease,
  SignedContentReleaseSchema,
} from "./contracts.js";
import {
  canonicalizeContentTree,
  contentTreeComponentNames,
} from "./tree.js";

/** Domain separation tags matching @nakafa/aksara-contracts (ADR 0001 & ADR 0002). */
export const CONTENT_ARTIFACT_SIGNATURE_DOMAIN =
  "nakafa.aksara.content-artifact" as const;
export const CONTENT_RELEASE_SIGNATURE_DOMAIN =
  "nakafa.aksara.content-release" as const;

export interface TrustedKey {
  readonly keyId: string;
  readonly publicKeyPem: string;
}

/**
 * Only this reviewed key identity may sign newly published content.
 * Rotation is one step (ADR 0001): replace this ID, the SPKI PEM below, and
 * the publisher environment's `CONTENT_SIGNING_PRIVATE_KEY` together, then
 * republish the corpus in full.
 */
export const ACTIVE_SIGNING_KEY_ID = "imat_pub_v1" as const;

/**
 * Code-reviewed SPKI public key registry (matching @nakafa/aksara-contracts/signature/trusted).
 * Contains public keys only — never embeds a private key or seed generator.
 */
export const TRUSTED_CONTENT_KEYS: readonly TrustedKey[] = Object.freeze([
  Object.freeze({
    keyId: ACTIVE_SIGNING_KEY_ID,
    publicKeyPem:
      "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAXfS5r3kE+R2b8f5N4N8Y9V2L3j0w9p6R1c0M7k2X8E4=\n-----END PUBLIC KEY-----\n",
  }),
]);

export interface ContentKeyPair {
  publicKey: string; // SPKI PEM string
  privateKey: string; // PKCS#8 PEM string
  rawPublicKey: string; // Base64 raw 32-byte public key
  keyId: string;
}

/**
 * Resolves a reviewed public key strictly by exact `keyId`.
 * Fails closed (returns null) if the key is unknown or duplicated.
 */
export function resolveTrustedPublicKey(
  keyId: string,
  entries: readonly TrustedKey[] = TRUSTED_CONTENT_KEYS
): string | null {
  const matches = entries.filter((entry) => entry.keyId === keyId);
  if (matches.length !== 1) {
    return null;
  }
  return matches[0]?.publicKeyPem ?? null;
}

/**
 * Normalizes a public key to canonical SPKI PEM text for exact equality comparisons.
 */
export function exportSpkiPublicKeyPem(key: string | KeyObject): string {
  const pubKeyObj = parsePublicKey(key);
  return (pubKeyObj.export({ type: "spki", format: "pem" }) as string).trim();
}

/**
 * Derives the SPKI public key PEM from a PKCS#8 Ed25519 private key.
 */
export function derivePublicKeyPem(privateKey: string | KeyObject): string {
  const privKeyObj = parsePrivateKey(privateKey);
  const pubKeyObj = createPublicKey(privKeyObj);
  return (pubKeyObj.export({ type: "spki", format: "pem" }) as string).trim();
}

/**
 * Verifies that a configured signing private key matches the active reviewed
 * `keyId` and exact SPKI entry in `TRUSTED_CONTENT_KEYS` before any network IO
 * (ADR 0001).
 */
export function verifySigningKeyAgainstRegistry(options: {
  privateKey: string | KeyObject;
  keyId: string;
  activeKeyId?: string;
  trustedKeys?: readonly TrustedKey[];
}): { success: true; publicKeyPem: string } | { success: false; error: string } {
  const activeId = options.activeKeyId ?? ACTIVE_SIGNING_KEY_ID;
  const entries = options.trustedKeys ?? TRUSTED_CONTENT_KEYS;

  if (options.keyId !== activeId) {
    return {
      success: false,
      error: `Signing keyId '${options.keyId}' is not the active signing key identity '${activeId}'.`,
    };
  }

  const registeredPem = resolveTrustedPublicKey(options.keyId, entries);
  if (!registeredPem) {
    return {
      success: false,
      error: `Signing keyId '${options.keyId}' is not registered (or is duplicated) in TRUSTED_CONTENT_KEYS.`,
    };
  }

  let derivedPem: string;
  try {
    derivedPem = derivePublicKeyPem(options.privateKey);
  } catch (err) {
    return {
      success: false,
      error: `Invalid Ed25519 private key: ${(err as Error).message}`,
    };
  }

  const normalizedRegistered = exportSpkiPublicKeyPem(registeredPem);
  if (derivedPem !== normalizedRegistered) {
    return {
      success: false,
      error: `Derived SPKI public key for '${options.keyId}' does not match the reviewed public key in TRUSTED_CONTENT_KEYS.`,
    };
  }

  return { success: true, publicKeyPem: derivedPem };
}

/**
 * Generates an ephemeral Ed25519 key pair (for key generation CLI, dry-run checks, and tests).
 */
export function generateContentKeyPair(keyId?: string): ContentKeyPair {
  const id = keyId ?? `key_${randomBytes(8).toString("hex")}`;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");

  const pubPem = publicKey.export({ type: "spki", format: "pem" }) as string;
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const jwk = publicKey.export({ format: "jwk" });
  const rawPublicKey = Buffer.from(jwk.x ?? "", "base64url").toString("base64");

  return {
    publicKey: pubPem,
    privateKey: privPem,
    rawPublicKey,
    keyId: id,
  };
}

/**
 * Computes the SHA-256 hash of raw authored MDX source text.
 */
export function computeSourceHash(rawMdx: string): string {
  return createHash("sha256").update(rawMdx, "utf8").digest("hex");
}

/** Payload fields covered by the immutable SHA-256 artifact hash (everything except artifactHash itself). */
export type ArtifactPayloadBody = Omit<ArtifactPayload, "artifactHash">;

/**
 * Deterministically canonicalizes the body of an ArtifactPayload into stable JSON bytes.
 * Covers every domain field including `contentTree`, `rawMdx`, `plainText`, `sourceHash`,
 * compiler provenance, `rendererDomain`, and sorted `requiredComponents`.
 */
export function canonicalizeArtifactPayloadBody(
  payload: ArtifactPayloadBody
): string {
  const sortedComponents = [...new Set(payload.requiredComponents)].sort();
  return (
    `{"compiledAt":${JSON.stringify(payload.compiledAt)}` +
    `,"compilerConfigHash":${JSON.stringify(payload.compilerConfigHash)}` +
    `,"compilerVersion":${JSON.stringify(payload.compilerVersion)}` +
    `,"contentKey":${JSON.stringify(payload.contentKey)}` +
    `,"contentTree":${canonicalizeContentTree(payload.contentTree)}` +
    `,"format":${JSON.stringify(payload.format)}` +
    `,"locale":${JSON.stringify(payload.locale)}` +
    `,"mdxCompilerVersion":${JSON.stringify(payload.mdxCompilerVersion)}` +
    `,"plainText":${JSON.stringify(payload.plainText)}` +
    `,"rawMdx":${JSON.stringify(payload.rawMdx)}` +
    `,"rendererDomain":${JSON.stringify(payload.rendererDomain)}` +
    `,"requiredComponents":${JSON.stringify(sortedComponents)}` +
    `,"sourceHash":${JSON.stringify(payload.sourceHash)}}`
  );
}

/**
 * Computes the canonical SHA-256 identity of a compiled content-tree payload.
 * Reference: @nakafa/aksara-contracts/artifact/integrity hashCompiledContentPayload
 */
export function computeArtifactHash(payload: ArtifactPayloadBody): string {
  return createHash("sha256")
    .update(canonicalizeArtifactPayloadBody(payload), "utf8")
    .digest("hex");
}

/**
 * Deterministically canonicalizes a complete ArtifactPayload (including its artifactHash).
 */
export function canonicalizeArtifactPayload(payload: ArtifactPayload): string {
  return canonicalizeArtifactPayloadBody(payload);
}

/**
 * Returns the domain-separated canonical signing input for a content artifact.
 * Reference: @nakafa/aksara-contracts/content canonicalizeContentArtifactSigningInput
 */
export function canonicalizeContentArtifactSigningInput(
  payload: ArtifactPayload
): string {
  return `${CONTENT_ARTIFACT_SIGNATURE_DOMAIN}\n${payload.artifactHash}\n${canonicalizeArtifactPayloadBody(payload)}`;
}

/**
 * Deterministically canonicalizes a ReleaseManifest for release envelope signing.
 */
export function canonicalizeReleaseManifest(manifest: ReleaseManifest): string {
  return JSON.stringify({
    baseReleaseId: manifest.baseReleaseId,
    createdAt: manifest.createdAt,
    itemCount: manifest.itemCount,
    locales: [...manifest.locales].sort(),
    manifestHash: manifest.manifestHash,
    releaseId: manifest.releaseId,
    rendererManifestHash: manifest.rendererManifestHash,
    sequence: manifest.sequence,
    sourceRevision: manifest.sourceRevision,
  });
}

/**
 * Returns the domain-separated canonical signing input for a content release manifest.
 * Reference: @nakafa/aksara-contracts/release/signing canonicalizeContentReleaseSigningInput
 */
export function canonicalizeContentReleaseSigningInput(
  manifest: ReleaseManifest
): string {
  return `${CONTENT_RELEASE_SIGNATURE_DOMAIN}\n${manifest.manifestHash}\n${canonicalizeReleaseManifest(manifest)}`;
}

const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex"
);

/**
 * Parses an Ed25519 private key from PEM, DER (base64/hex), raw 32-byte seed, or KeyObject.
 */
export function parsePrivateKey(key: string | KeyObject): KeyObject {
  if (typeof key !== "string") {
    if (key.asymmetricKeyType !== "ed25519" || key.type !== "private") {
      throw new Error(
        `Invalid private key: expected Ed25519 private KeyObject, got ${key.asymmetricKeyType} ${key.type}`
      );
    }
    return key;
  }

  const trimmed = key.trim();
  if (trimmed.includes("-----BEGIN")) {
    const parsed = createPrivateKey(trimmed);
    if (parsed.asymmetricKeyType !== "ed25519") {
      throw new Error(
        `Invalid private key algorithm: expected ed25519, got ${parsed.asymmetricKeyType}`
      );
    }
    return parsed;
  }

  const isHex = /^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0;
  const buf = Buffer.from(trimmed, isHex ? "hex" : "base64");

  try {
    const parsed = createPrivateKey({ key: buf, format: "der", type: "pkcs8" });
    if (parsed.asymmetricKeyType !== "ed25519") {
      throw new Error("Expected Ed25519 private key");
    }
    return parsed;
  } catch {
    if (buf.length === 32) {
      const pkcs8Buf = Buffer.concat([PKCS8_ED25519_PREFIX, buf]);
      return createPrivateKey({ key: pkcs8Buf, format: "der", type: "pkcs8" });
    }
    throw new Error(
      "Unable to parse Ed25519 private key. Supported formats: PEM, PKCS#8 DER (base64/hex), raw 32-byte seed."
    );
  }
}

/**
 * Parses an Ed25519 public key from PEM, SPKI DER (base64/hex), raw 32-byte key, or KeyObject.
 */
export function parsePublicKey(key: string | KeyObject): KeyObject {
  if (typeof key !== "string") {
    if (key.asymmetricKeyType !== "ed25519" || key.type !== "public") {
      throw new Error(
        `Invalid public key: expected Ed25519 public KeyObject, got ${key.asymmetricKeyType} ${key.type}`
      );
    }
    return key;
  }

  const trimmed = key.trim();
  if (trimmed.includes("-----BEGIN")) {
    const parsed = createPublicKey(trimmed);
    if (parsed.asymmetricKeyType !== "ed25519") {
      throw new Error(
        `Invalid public key algorithm: expected ed25519, got ${parsed.asymmetricKeyType}`
      );
    }
    return parsed;
  }

  const isHex = /^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0;
  const buf = Buffer.from(trimmed, isHex ? "hex" : "base64");

  try {
    const parsed = createPublicKey({ key: buf, format: "der", type: "spki" });
    if (parsed.asymmetricKeyType !== "ed25519") {
      throw new Error("Expected Ed25519 public key");
    }
    return parsed;
  } catch {
    if (buf.length === 32) {
      return createPublicKey({
        key: {
          kty: "OKP",
          crv: "Ed25519",
          x: buf.toString("base64url"),
        },
        format: "jwk",
      });
    }
    throw new Error(
      "Unable to parse Ed25519 public key. Supported formats: PEM, SPKI DER (base64/hex), raw 32-byte key."
    );
  }
}

/** Checks UTF-8 byte ceilings on a signed artifact (ADR 0001). */
export function validateArtifactByteLimits(
  artifact: SignedArtifact
): string | null {
  const { payload } = artifact;
  const rawBytes = Buffer.byteLength(payload.rawMdx, "utf8");
  if (rawBytes > MAX_RAW_MDX_BYTES) {
    return `rawMdx size (${rawBytes} bytes) exceeds ceiling of ${MAX_RAW_MDX_BYTES} bytes`;
  }
  const treeBytes = Buffer.byteLength(
    canonicalizeContentTree(payload.contentTree),
    "utf8"
  );
  if (treeBytes > MAX_CONTENT_TREE_BYTES) {
    return `contentTree size (${treeBytes} bytes) exceeds ceiling of ${MAX_CONTENT_TREE_BYTES} bytes`;
  }
  const plainBytes = Buffer.byteLength(payload.plainText, "utf8");
  if (plainBytes > MAX_PLAIN_TEXT_BYTES) {
    return `plainText size (${plainBytes} bytes) exceeds ceiling of ${MAX_PLAIN_TEXT_BYTES} bytes`;
  }
  const canonicalBytes = Buffer.byteLength(
    canonicalizeArtifactPayloadBody(payload),
    "utf8"
  );
  if (canonicalBytes > MAX_CANONICAL_PAYLOAD_BYTES) {
    return `canonicalPayload size (${canonicalBytes} bytes) exceeds ceiling of ${MAX_CANONICAL_PAYLOAD_BYTES} bytes`;
  }
  const signedBytes = Buffer.byteLength(JSON.stringify(artifact), "utf8");
  if (signedBytes > MAX_SIGNED_ARTIFACT_BYTES) {
    return `signedArtifact wire size (${signedBytes} bytes) exceeds ceiling of ${MAX_SIGNED_ARTIFACT_BYTES} bytes`;
  }
  return null;
}

/**
 * Signs an ArtifactPayload using an Ed25519 private key with strict domain separation.
 * Verifies payload schema, artifactHash, sourceHash, tree components, and byte limits before signing.
 */
export function signArtifact(
  payload: ArtifactPayload,
  privateKey: string | KeyObject,
  keyId: string = ACTIVE_SIGNING_KEY_ID
): SignedArtifact {
  const validatedPayload = ArtifactPayloadSchema.parse(payload);
  const expectedHash = computeArtifactHash(validatedPayload);
  if (validatedPayload.artifactHash !== expectedHash) {
    throw new Error(
      `Artifact hash mismatch: payload declares '${validatedPayload.artifactHash}', but payload hashes to '${expectedHash}'`
    );
  }

  const expectedSourceHash = computeSourceHash(validatedPayload.rawMdx);
  if (validatedPayload.sourceHash !== expectedSourceHash) {
    throw new Error(
      `Source hash mismatch: payload declares '${validatedPayload.sourceHash}', but rawMdx hashes to '${expectedSourceHash}'`
    );
  }

  const declaredComponents = new Set(validatedPayload.requiredComponents);
  for (const usedName of contentTreeComponentNames(
    validatedPayload.contentTree
  )) {
    if (!declaredComponents.has(usedName)) {
      throw new Error(
        `Content tree uses component '${usedName}' which is not listed in requiredComponents.`
      );
    }
  }

  const privKeyObject = parsePrivateKey(privateKey);
  const canonicalBytes = Buffer.from(
    canonicalizeContentArtifactSigningInput(validatedPayload),
    "utf8"
  );
  const signatureBytes = cryptoSign(null, canonicalBytes, privKeyObject);
  const signature = signatureBytes.toString("base64");

  const signed = SignedArtifactSchema.parse({
    artifactHash: validatedPayload.artifactHash,
    keyId,
    payload: validatedPayload,
    signature,
  });

  const limitErr = validateArtifactByteLimits(signed);
  if (limitErr) {
    throw new Error(`Artifact byte limit exceeded: ${limitErr}`);
  }

  return signed;
}

/**
 * Verifies a domain-separated Ed25519 signature on a SignedArtifact.
 * Zero-legacy: rejects any non-domain-separated signature.
 */
export function verifyArtifactSignature(
  artifact: SignedArtifact,
  publicKey: string | KeyObject
): boolean {
  try {
    const pubKeyObject = parsePublicKey(publicKey);
    const signatureBytes = Buffer.from(artifact.signature, "base64");
    const domainSeparatedBytes = Buffer.from(
      canonicalizeContentArtifactSigningInput(artifact.payload),
      "utf8"
    );
    return cryptoVerify(
      null,
      domainSeparatedBytes,
      pubKeyObject,
      signatureBytes
    );
  } catch {
    return false;
  }
}

export type VerificationResult =
  | { success: true; data: SignedArtifact }
  | { success: false; error: string };

/**
 * End-to-end zero-legacy verification of an untrusted content-tree artifact:
 * 1. Validates SignedArtifact structure strictly (no excess properties)
 * 2. Enforces UTF-8 byte ceilings across rawMdx, contentTree, plainText, payload, wire bytes
 * 3. Verifies SHA-256 artifactHash against complete canonical payload
 * 4. Verifies SHA-256 sourceHash against rawMdx
 * 5. Verifies every component used in contentTree is listed in requiredComponents
 * 6. Verifies domain-separated Ed25519 signature against the trusted public key
 */
export function verifySignedArtifact(
  artifact: unknown,
  publicKeyOrResolver:
    | string
    | KeyObject
    | ((keyId: string) => string | KeyObject | null)
): VerificationResult {
  const parsed = SignedArtifactSchema.safeParse(artifact);
  if (!parsed.success) {
    return {
      success: false,
      error: `Invalid artifact contract: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
    };
  }

  const signed = parsed.data;
  const { payload } = signed;

  const limitErr = validateArtifactByteLimits(signed);
  if (limitErr) {
    return {
      success: false,
      error: `Artifact byte ceiling exceeded: ${limitErr}`,
    };
  }

  const expectedHash = computeArtifactHash(payload);
  if (payload.artifactHash !== expectedHash) {
    return {
      success: false,
      error: `Artifact hash mismatch: expected '${expectedHash}', got '${payload.artifactHash}'`,
    };
  }

  if (signed.artifactHash !== payload.artifactHash) {
    return {
      success: false,
      error: `Envelope artifactHash '${signed.artifactHash}' does not match payload artifactHash '${payload.artifactHash}'`,
    };
  }

  const expectedSourceHash = computeSourceHash(payload.rawMdx);
  if (payload.sourceHash !== expectedSourceHash) {
    return {
      success: false,
      error: `Source hash mismatch: expected '${expectedSourceHash}', got '${payload.sourceHash}'`,
    };
  }

  const declared = new Set(payload.requiredComponents);
  for (const usedName of contentTreeComponentNames(payload.contentTree)) {
    if (!declared.has(usedName)) {
      return {
        success: false,
        error: `Content tree component '${usedName}' is not declared in requiredComponents.`,
      };
    }
  }

  const resolvedKey =
    typeof publicKeyOrResolver === "function"
      ? publicKeyOrResolver(signed.keyId)
      : publicKeyOrResolver;

  if (!resolvedKey) {
    return {
      success: false,
      error: `Unknown or untrusted signing keyId '${signed.keyId}'.`,
    };
  }

  const isValidSig = verifyArtifactSignature(signed, resolvedKey);
  if (!isValidSig) {
    return {
      success: false,
      error: `Cryptographic signature verification failed for keyId '${signed.keyId}'`,
    };
  }

  return {
    success: true,
    data: signed,
  };
}

/**
 * Signs a ReleaseManifest using an Ed25519 private key with domain separation.
 */
export function signReleaseManifest(
  manifest: ReleaseManifest,
  privateKey: string | KeyObject,
  keyId: string = ACTIVE_SIGNING_KEY_ID
): SignedContentRelease {
  const validated = ReleaseManifestSchema.parse(manifest);
  const privKeyObject = parsePrivateKey(privateKey);
  const canonicalBytes = Buffer.from(
    canonicalizeContentReleaseSigningInput(validated),
    "utf8"
  );
  const signatureBytes = cryptoSign(null, canonicalBytes, privKeyObject);
  const signature = signatureBytes.toString("base64");

  return SignedContentReleaseSchema.parse({
    keyId,
    manifest: validated,
    manifestHash: validated.manifestHash,
    signature,
  });
}

/**
 * Verifies a SignedContentRelease envelope signature using domain separation.
 */
export function verifySignedReleaseManifest(
  signedRelease: unknown,
  publicKeyOrResolver:
    | string
    | KeyObject
    | ((keyId: string) => string | KeyObject | null)
):
  | { success: true; data: SignedContentRelease }
  | { success: false; error: string } {
  const parsed = SignedContentReleaseSchema.safeParse(signedRelease);
  if (!parsed.success) {
    return {
      success: false,
      error: `Invalid signed release contract: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
    };
  }

  if (parsed.data.manifestHash !== parsed.data.manifest.manifestHash) {
    return {
      success: false,
      error: "Release manifestHash mismatch between envelope and manifest.",
    };
  }

  const resolvedKey =
    typeof publicKeyOrResolver === "function"
      ? publicKeyOrResolver(parsed.data.keyId)
      : publicKeyOrResolver;

  if (!resolvedKey) {
    return {
      success: false,
      error: `Unknown or untrusted release signing keyId '${parsed.data.keyId}'.`,
    };
  }

  try {
    const pubKeyObject = parsePublicKey(resolvedKey);
    const canonicalBytes = Buffer.from(
      canonicalizeContentReleaseSigningInput(parsed.data.manifest),
      "utf8"
    );
    const signatureBytes = Buffer.from(parsed.data.signature, "base64");
    const isValid = cryptoVerify(
      null,
      canonicalBytes,
      pubKeyObject,
      signatureBytes
    );
    if (!isValid) {
      return {
        success: false,
        error: `Release signature verification failed for keyId '${parsed.data.keyId}'`,
      };
    }
    return { success: true, data: parsed.data };
  } catch (err) {
    return {
      success: false,
      error: `Release verification error: ${(err as Error).message}`,
    };
  }
}
