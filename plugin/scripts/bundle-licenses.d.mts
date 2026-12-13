/** A Rolldown plugin: it goes as it is in the plugins of Vite 8 and of tsdown. */
export interface BundleLicensesPlugin {
  name: "bundle-licenses";
  generateBundle(this: unknown, outputOptions: unknown, bundle: unknown): void;
}

export interface LicenseException {
  /** The name of the package; "-*" at the end stands for every name that starts with what is before the "*". */
  name: string;
  /** The SPDX expression of its license, as its package.json states it. */
  license: string;
  /** false: only to build and test with; a build that bundles it fails. */
  distribute: boolean;
  reason: string;
}

export interface LicenseAllowlist {
  allow: string[];
  exceptions?: LicenseException[];
}

export interface BundleLicensesOptions {
  /** The path of the allowlist (a JSON file, relative to the folder the build runs in), or the allowlist. */
  allowlist: string | LicenseAllowlist;
  /** The folder of the package being built. Default: process.cwd(). */
  root?: string;
  /** The name of the license file in the output. Default: "THIRD-PARTY-LICENSES". */
  fileName?: string;
  /** The file with the license of a package that ships none, by the name of the package. */
  licenseFiles?: Record<string, string>;
  /** Add to the license file that an earlier build left in the same output folder. */
  merge?: boolean;
}

export interface BundledPackage {
  name: string;
  version: string;
  license: string | undefined;
  source?: string | undefined;
  dir: string;
  /** The names in "dependencies" of its package.json. */
  dependencies?: string[];
  licenseFiles: string[];
  noticeFiles?: string[];
}

export const LICENSE_FILE_NAME: string;
export function namesMatch(pattern: string, name: string): boolean;
export function isAllowed(expression: string, allowed: Set<string>): boolean;
export function packageOf(
  file: string,
  cache?: Map<string, Omit<BundledPackage, "licenseFiles" | "noticeFiles"> | undefined>,
): Omit<BundledPackage, "licenseFiles" | "noticeFiles"> | undefined;
export function installedDir(name: string, fromDir: string): string | undefined;
export function withDependencies<T extends Omit<BundledPackage, "licenseFiles" | "noticeFiles">>(
  packages: T[],
  options?: { self?: { dir: string }; cache?: Map<string, unknown> },
): T[];
export function textFilesOf(dir: string): { licenses: string[]; notices: string[] };
export function bundleProblems(
  allowlist: LicenseAllowlist,
  packages: BundledPackage[],
  options?: { root?: string },
): string[];
export function renderLicenses(packages: BundledPackage[]): string;
export function mergeLicenses(...texts: string[]): string;
export function bundleLicenses(options: BundleLicensesOptions): BundleLicensesPlugin;
