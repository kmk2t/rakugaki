export function packedFileProblems(files: { path: string }[]): string[];
export function publishedManifestProblems(
  published: Record<string, unknown>,
  manifest: Record<string, unknown>,
): string[];
