import {
  AKSARA_COMPILER_VERSION,
  ALLOWED_COMPONENTS,
  createRendererManifest,
  MDX_COMPILER_VERSION,
} from "@shoklan/pustaka-contracts";

export function handleHealthRequest(): Response {
  const manifest = createRendererManifest(ALLOWED_COMPONENTS);
  return Response.json(
    {
      status: "ok",
      compilerVersion: AKSARA_COMPILER_VERSION,
      mdxCompilerVersion: MDX_COMPILER_VERSION,
      rendererManifestHash: manifest.manifestHash,
      allowedComponents: [...ALLOWED_COMPONENTS],
    },
    { status: 200 }
  );
}
