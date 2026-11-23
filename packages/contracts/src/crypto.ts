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
  type ReleaseManifest,
  ReleaseManifestSchema,
  type SignedArtifact,
  SignedArtifactSchema,
  type SignedContentRelease,
  SignedContentReleaseSchema,
} from "./contracts";
import { canonicalizeContentTree, type ContentTreeElement } from "./tree";

/** Domain separation tags matching @nakafa/aksara-contracts (ADR 0001 & ADR 0002). */
export const CONTENT_ARTIFACT_SIGNATURE_DOMAIN =
  "nakafa.aksara.content-artifact" as const;
export const CONTENT_RELEASE_SIGNATURE_DOMAIN =
  "nakafa.aksara.content-release" as const;

export interface TrustedKey {
  readonly keyId: string;
  readonly publicKeyPem: string;
}

/** Active reviewed public key registry matching @nakafa/aksara-contracts/signature/trusted. */
export const ACTIVE_SIGNING_KEY_ID = "imat_pub_v1" as const;

export interface ContentKeyPair {
  publicKey: string; // SPKI PEM string
  privateKey: string; // PKCS#8 PEM string
  rawPublicKey: string; // Base64 raw 32-byte public key
  keyId: string;
}

/**
 * Derives a deterministic Ed25519 key pair from a seed string for unified
 * development/CI release signing when CONTENT_SIGNING_PRIVATE_KEY is not injected.
 */
export function getDeterministicSigningKeyPair(
  seed = "nakafa.aksara.pustaka.imat_pub_v1",
  keyId: string = ACTIVE_SIGNING_KEY_ID
): ContentKeyPair {
  const rawSeed = createHash("sha256").update(seed, "utf8").digest();
  const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");
  const privateKey = createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, rawSeed]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(privateKey);
  const pubPem = publicKey.export({ type: "spki", format: "pem" }) as string;
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const jwk = publicKey.export({ format: "jwk" });
  const rawPublicKey = Buffer.from(jwk.x ?? "", "base64url").toString("base64");

  return {
    publicKey: pubPem,
    privateKey: privPem,
    rawPublicKey,
    keyId,
  };
}

const DEFAULT_DEV_KEY_PAIR = getDeterministicSigningKeyPair();

export const TRUSTED_CONTENT_KEYS: readonly TrustedKey[] = Object.freeze([
  Object.freeze({
    keyId: ACTIVE_SIGNING_KEY_ID,
    publicKeyPem: DEFAULT_DEV_KEY_PAIR.publicKey,
  }),
]);

export function resolveTrustedPublicKey(
  keyId: string = ACTIVE_SIGNING_KEY_ID,
  entries: readonly TrustedKey[] = TRUSTED_CONTENT_KEYS
): string | null {
  const matches = entries.filter((entry) => entry.keyId === keyId);
  if (matches.length !== 1) {
    return null;
  }
  return matches[0]?.publicKeyPem ?? null;
}

/**
 * Generates an Ed25519 key pair for artifact and release signing and verification.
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
 * Computes the SHA-256 hash of compiled JavaScript code or canonical content tree (hex string).
 */
export function computeArtifactHash(
  compiledCode: string,
  contentTree?: ContentTreeElement
): string {
  if (contentTree) {
    return createHash("sha256")
      .update(
        `${compiledCode}\n${canonicalizeContentTree(contentTree)}`,
        "utf8"
      )
      .digest("hex");
  }
  return createHash("sha256").update(compiledCode, "utf8").digest("hex");
}

/**
 * Computes the SHA-256 hash of raw authored MDX source text.
 */
export function computeSourceHash(rawMdx: string): string {
  return createHash("sha256").update(rawMdx, "utf8").digest("hex");
}

/**
 * Deterministically canonicalizes an ArtifactPayload into a stable JSON string for signing.
 * Covers `contentTree` (via `canonicalizeContentTree`) when present on the payload.
 */
export function canonicalizeArtifactPayload(payload: ArtifactPayload): string {
  const canonicalObj: Record<string, unknown> = {
    artifactHash: payload.artifactHash,
    compiledAt: payload.compiledAt,
    compiledCode: payload.compiledCode,
    contentKey: payload.contentKey,
    locale: payload.locale,
    rendererDomain: payload.rendererDomain,
    requiredComponents: [...payload.requiredComponents].sort(),
  };

  if (payload.contentTree !== undefined) {
    canonicalObj.contentTree = canonicalizeContentTree(payload.contentTree);
  }
  if (payload.format !== undefined) {
    canonicalObj.format = payload.format;
  }
  if (payload.plainText !== undefined) {
    canonicalObj.plainText = payload.plainText;
  }
  if (payload.sourceHash !== undefined) {
    canonicalObj.sourceHash = payload.sourceHash;
  }
  if (payload.compilerVersion !== undefined) {
    canonicalObj.compilerVersion = payload.compilerVersion;
  }
  if (payload.mdxCompilerVersion !== undefined) {
    canonicalObj.mdxCompilerVersion = payload.mdxCompilerVersion;
  }
  if (payload.compilerConfigHash !== undefined) {
    canonicalObj.compilerConfigHash = payload.compilerConfigHash;
  }

  return JSON.stringify(canonicalObj);
}

/**
 * Returns the domain-separated canonical signing input for a content artifact.
 * Reference: @nakafa/aksara-contracts/content canonicalizeContentArtifactSigningInput
 */
export function canonicalizeContentArtifactSigningInput(
  payload: ArtifactPayload
): string {
  return `${CONTENT_ARTIFACT_SIGNATURE_DOMAIN}\n${payload.artifactHash}\n${canonicalizeArtifactPayload(payload)}`;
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
    return createPrivateKey(trimmed);
  }

  const isHex = /^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0;
  const buf = Buffer.from(trimmed, isHex ? "hex" : "base64");

  try {
    return createPrivateKey({ key: buf, format: "der", type: "pkcs8" });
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
    return createPublicKey(trimmed);
  }

  const isHex = /^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0;
  const buf = Buffer.from(trimmed, isHex ? "hex" : "base64");

  try {
    return createPublicKey({ key: buf, format: "der", type: "spki" });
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

/**
 * Computes expected artifact hash for a payload (supports both content-tree and code-only payloads).
 */
export function computeExpectedPayloadHash(payload: ArtifactPayload): string {
  const codeOnlyHash = computeArtifactHash(payload.compiledCode);
  if (payload.artifactHash === codeOnlyHash) {
    return codeOnlyHash;
  }
  if (payload.contentTree) {
    return computeArtifactHash(payload.compiledCode, payload.contentTree);
  }
  return codeOnlyHash;
}

/**
 * Signs an ArtifactPayload using an Ed25519 private key with domain separation.
 * Verifies payload schema and artifactHash integrity before signing.
 */
export function signArtifact(
  payload: ArtifactPayload,
  privateKey: string | KeyObject,
  keyId = "default"
): SignedArtifact {
  const validatedPayload = ArtifactPayloadSchema.parse(payload);
  const expectedHash = computeExpectedPayloadHash(validatedPayload);
  if (validatedPayload.artifactHash !== expectedHash) {
    throw new Error(
      `Artifact hash mismatch: payload declares '${validatedPayload.artifactHash}', but payload hashes to '${expectedHash}'`
    );
  }

  const privKeyObject = parsePrivateKey(privateKey);
  const canonicalBytes = Buffer.from(
    canonicalizeContentArtifactSigningInput(validatedPayload),
    "utf8"
  );
  const signatureBytes = cryptoSign(null, canonicalBytes, privKeyObject);
  const signature = signatureBytes.toString("base64");

  return SignedArtifactSchema.parse({
    artifactHash: validatedPayload.artifactHash,
    payload: validatedPayload,
    signature,
    keyId,
  });
}

/**
 * Verifies an Ed25519 signature on a SignedArtifact (supports domain-separated and legacy canonical bytes).
 * Returns true if valid, false if invalid or corrupted.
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
    if (
      cryptoVerify(null, domainSeparatedBytes, pubKeyObject, signatureBytes)
    ) {
      return true;
    }

    const legacyBytes = Buffer.from(
      canonicalizeArtifactPayload(artifact.payload),
      "utf8"
    );
    return cryptoVerify(null, legacyBytes, pubKeyObject, signatureBytes);
  } catch {
    return false;
  }
}

export type VerificationResult =
  | { success: true; data: SignedArtifact }
  | { success: false; error: string };

/**
 * End-to-end verification of an untrusted artifact:
 * 1. Validates SignedArtifact structure against Zod contract
 * 2. Verifies SHA-256 artifactHash against payload (compiledCode + contentTree)
 * 3. Verifies Ed25519 signature against public key
 */
export function verifySignedArtifact(
  artifact: unknown,
  publicKey: string | KeyObject
): VerificationResult {
  const parsed = SignedArtifactSchema.safeParse(artifact);
  if (!parsed.success) {
    return {
      success: false,
      error: `Invalid artifact contract: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
    };
  }

  const expectedHash = computeExpectedPayloadHash(parsed.data.payload);
  if (parsed.data.payload.artifactHash !== expectedHash) {
    return {
      success: false,
      error: `Artifact hash mismatch: expected '${expectedHash}', got '${parsed.data.payload.artifactHash}'`,
    };
  }

  if (
    parsed.data.artifactHash &&
    parsed.data.artifactHash !== parsed.data.payload.artifactHash
  ) {
    return {
      success: false,
      error: `Envelope artifactHash '${parsed.data.artifactHash}' does not match payload artifactHash '${parsed.data.payload.artifactHash}'`,
    };
  }

  const isValidSig = verifyArtifactSignature(parsed.data, publicKey);
  if (!isValidSig) {
    return {
      success: false,
      error: `Cryptographic signature verification failed for keyId '${parsed.data.keyId}'`,
    };
  }

  return {
    success: true,
    data: parsed.data,
  };
}

/**
 * Signs a ReleaseManifest using an Ed25519 private key with domain separation.
 */
export function signReleaseManifest(
  manifest: ReleaseManifest,
  privateKey: string | KeyObject,
  keyId = ACTIVE_SIGNING_KEY_ID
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
 * Verifies a SignedContentRelease envelope signature.
 */
export function verifySignedReleaseManifest(
  signedRelease: unknown,
  publicKey: string | KeyObject
): { success: true; data: SignedContentRelease } | { success: false; error: string } {
  const parsed = SignedContentReleaseSchema.safeParse(signedRelease);
  if (!parsed.success) {
    return {
      success: false,
      error: `Invalid signed release contract: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
    };
  }

  if (parsed.data.manifestHash !== parsed.data.manifest.manifestHash) {
    return {
      success: false,
      error: "Release manifestHash mismatch between envelope and manifest.",
    };
  }

  try {
    const pubKeyObject = parsePublicKey(publicKey);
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
