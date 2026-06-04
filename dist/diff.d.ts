import { ChangedArea, LineRange } from './types';
export interface PullRequestDiff {
    number: number;
    headSha: string;
    changedFiles: ParsedFile[];
}
export interface ParsedFile {
    filename: string;
    status: 'added' | 'modified' | 'removed' | 'renamed';
    changedRanges: LineRange[];
    patch?: string;
}
/**
 * Fetches the list of changed files and their diff patches for the current PR
 * via the GitHub REST API, then parses each patch into structured line ranges.
 *
 * Requires a `pull_request` event context — throws if called on any other event.
 * Paginates through all changed files automatically.
 */
export declare function fetchPRDiff(token: string): Promise<PullRequestDiff>;
/**
 * Classifies a file into one of four categories based on its path.
 *
 * Evaluation order:
 * 1. `ignorePaths` patterns → `'docs'` (treated as low-signal noise)
 * 2. `testFilePatterns` → `'test'`
 * 3. Known config extensions (yml, json, toml, etc.) → `'config'`
 * 4. Known doc extensions (md, txt, rst, adoc) → `'docs'`
 * 5. Everything else → `'production'`
 */
export declare function classifyFile(filename: string, testFilePatterns: string[], ignorePatterns: string[]): ChangedArea['fileType'];
