export const VERSION_UNTIL_A_RELEASE_TAG: string;
export const ACCIDENTAL_PUBLISH_GUARD: string;
export const DEVELOPMENT_FIELDS: string[];
export const REPOSITORY_ONLY_FIELDS: string[];
export function publishedManifest(pkg: Record<string, unknown>): Record<string, unknown>;
export function packForPublish(root: string, destination: string): string;
