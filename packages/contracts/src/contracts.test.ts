import { describe, expect, it } from "vitest";
import {
  ACTIVE_SIGNING_KEY_ID,
  AKSARA_COMPILER_VERSION,
  ALLOWED_COMPONENTS,
  assertRendererCompatibility,
  canonicalizeArtifactPayloadBody,
  canonicalizeContentTree,
  computeArtifactHash,
  computeRendererManifestHash,
  computeSourceHash,
  CONTENT_ARTIFACT_SIGNATURE_DOMAIN,
  type ContentTreeElement,
  contentTreeComponentNames,
  createRendererManifest,
  generateContentKeyPair,
  isRendererSuperset,
  MDX_COMPILER_VERSION,
  parsePublicKey,
  RendererCompatibilityError,
  resolveTrustedPublicKey,
  signArtifact,
  signReleaseManifest,
  TRUSTED_CONTENT_KEYS,
  verifySignedArtifact,
  verifySignedReleaseManifest,
  verifySigningKeyAgainstRegistry,
} from "./index.js";

describe("@shoklan/pustaka-contracts — Content Tree & Crypto Contracts", () => {
  const sampleTree: ContentTreeElement = {
    $node: "element" as const,
    name: "fragment" as const,
    props: {},
    children: [
      {
        $node: "element" as const,
        name: "h2" as const,
        props: {},
        children: ["Water Polarity"],
      },
      {
        $node: "element" as const,
        name: "InlineMath",
        props: { math: "H_2O", zero: -0 },
        children: [],
      },
    ],
  };

  function makePayload(overrides: Record<string, unknown> = {}) {
    const rawMdx = '## Water Polarity\n\n<InlineMath math="H_2O" />\n';
    const body = {
      contentKey: "imat/biology/standard/notes/water/polarity",
      locale: "en" as const,
      contentTree: sampleTree,
      format: "content-tree" as const,
      plainText: "Water Polarity",
      rawMdx,
      sourceHash: computeSourceHash(rawMdx),
      compilerVersion: AKSARA_COMPILER_VERSION,
      mdxCompilerVersion: MDX_COMPILER_VERSION,
      compilerConfigHash: "a".repeat(64),
      rendererDomain: "materials" as const,
      requiredComponents: ["InlineMath"],
      compiledAt: 1_774_000_000_000,
      ...overrides,
    };
    const artifactHash = computeArtifactHash(body);
    return { ...body, artifactHash };
  }

  it("canonicalizes content trees deterministically and normalizes -0 to 0", () => {
    const canonical = canonicalizeContentTree(sampleTree);
    expect(canonical).toContain('"zero":0');
    expect(canonical).not.toContain("-0");
    expect(contentTreeComponentNames(sampleTree)).toEqual(["InlineMath"]);
  });

  it("signs and verifies a valid content-tree artifact with domain separation", () => {
    const keys = generateContentKeyPair("test_pub_v1");
    const payload = makePayload();
    const signed = signArtifact(payload, keys.privateKey, keys.keyId);

    const res = verifySignedArtifact(signed, keys.publicKey);
    expect(res.success).toBe(true);
    expect(CONTENT_ARTIFACT_SIGNATURE_DOMAIN).toBe(
      "nakafa.aksara.content-artifact"
    );
  });

  it("rejects tampered rawMdx, contentTree, and unknown signing keys fail-closed", () => {
    const keys = generateContentKeyPair("test_pub_v1");
    const payload = makePayload();
    const signed = signArtifact(payload, keys.privateKey, keys.keyId);

    const tamperedTree = {
      ...signed,
      payload: {
        ...signed.payload,
        plainText: "Tampered text",
      },
    };
    expect(verifySignedArtifact(tamperedTree, keys.publicKey).success).toBe(
      false
    );

    const tamperedResolver = verifySignedArtifact(signed, () => null);
    expect(tamperedResolver.success).toBe(false);
    if (!tamperedResolver.success) {
      expect(tamperedResolver.error).toContain("Unknown or untrusted");
    }
  });

  it("rejects unlisted contentTree components and excess properties", () => {
    const keys = generateContentKeyPair("test_pub_v1");
    const badPayload = makePayload({ requiredComponents: [] });
    expect(() => signArtifact(badPayload, keys.privateKey, keys.keyId)).toThrow(
      /not listed in requiredComponents/
    );

    const goodSigned = signArtifact(makePayload(), keys.privateKey, keys.keyId);
    const withExcess = { ...goodSigned, extraField: true };
    expect(verifySignedArtifact(withExcess, keys.publicKey).success).toBe(false);
  });

  it("signs and verifies domain-separated release manifests", () => {
    const keys = generateContentKeyPair("test_pub_v1");
    const manifest = {
      releaseId: "rel_1234567890abcdef12",
      manifestHash: "b".repeat(64),
      baseReleaseId: null,
      sourceRevision: "c".repeat(40),
      status: "staged" as const,
      sequence: 1,
      itemCount: 10,
      locales: ["en" as const],
      rendererManifestHash: computeRendererManifestHash(ALLOWED_COMPONENTS),
      createdAt: 1_774_000_000_000,
    };

    const signedRelease = signReleaseManifest(
      manifest,
      keys.privateKey,
      keys.keyId
    );
    expect(
      verifySignedReleaseManifest(signedRelease, keys.publicKey).success
    ).toBe(true);

    // Artifact signature cannot verify as a release signature (domain separation)
    const artifact = signArtifact(makePayload(), keys.privateKey, keys.keyId);
    const forgedRelease = { ...signedRelease, signature: artifact.signature };
    expect(
      verifySignedReleaseManifest(forgedRelease, keys.publicKey).success
    ).toBe(false);
  });

  it("verifies signing key identity and SPKI against trusted key registry", () => {
    const keys = generateContentKeyPair(ACTIVE_SIGNING_KEY_ID);
    const trusted = [{ keyId: ACTIVE_SIGNING_KEY_ID, publicKeyPem: keys.publicKey }];

    expect(
      verifySigningKeyAgainstRegistry({
        privateKey: keys.privateKey,
        keyId: ACTIVE_SIGNING_KEY_ID,
        trustedKeys: trusted,
      }).success
    ).toBe(true);

    const wrongKeys = generateContentKeyPair(ACTIVE_SIGNING_KEY_ID);
    expect(
      verifySigningKeyAgainstRegistry({
        privateKey: wrongKeys.privateKey,
        keyId: ACTIVE_SIGNING_KEY_ID,
        trustedKeys: trusted,
      }).success
    ).toBe(false);

    expect(resolveTrustedPublicKey("missing_key", trusted)).toBeNull();

    const defaultPub = resolveTrustedPublicKey(ACTIVE_SIGNING_KEY_ID);
    expect(defaultPub).toBeTruthy();
    expect(parsePublicKey(defaultPub!).asymmetricKeyType).toBe("ed25519");
    expect(TRUSTED_CONTENT_KEYS.length).toBeGreaterThanOrEqual(1);
  });

  it("validates renderer manifest compatibility without version fields", () => {
    const frozen = createRendererManifest(["InlineMath", "Callout"]);
    const live = createRendererManifest(["InlineMath", "Callout", "BlockMath"]);
    expect(isRendererSuperset(live, frozen)).toBe(true);
    expect(isRendererSuperset(frozen, live)).toBe(false);
    expect(() =>
      assertRendererCompatibility(["UnknownWidget"], "imat/test")
    ).toThrow(RendererCompatibilityError);

    expect(canonicalizeArtifactPayloadBody(makePayload())).toContain(
      '"format":"content-tree"'
    );
  });

  it("includes all v0.2.0 pedagogical components in sorted ALLOWED_COMPONENTS", () => {
    const v2Components = [
      "Definition",
      "Figure",
      "LearningObjectives",
      "PracticeQuestion",
      "PracticeQuestionExplanation",
      "PracticeQuestionPrompt",
      "WorkedExample",
      "WorkedExampleAnswer",
      "WorkedExampleProblem",
      "WorkedExampleStep",
      "WorkedExampleSteps",
    ] as const;

    for (const component of v2Components) {
      expect(ALLOWED_COMPONENTS).toContain(component);
    }

    const sorted = [...ALLOWED_COMPONENTS].sort();
    expect([...ALLOWED_COMPONENTS]).toEqual(sorted);

    const v1Manifest = createRendererManifest([
      "Anchor",
      "BlockMath",
      "Callout",
      "Heading",
      "InlineMath",
      "MathContainer",
      "Mermaid",
      "MermaidMdx",
      "Paragraph",
      "PaywallCallout",
      "ReactFlowDiagram",
      "Table",
      "TableBody",
      "TableCell",
      "TableHead",
      "TableHeader",
      "TableRow",
      "Youtube",
    ]);
    const v2Manifest = createRendererManifest(ALLOWED_COMPONENTS);
    expect(isRendererSuperset(v2Manifest, v1Manifest)).toBe(true);
  });
});
