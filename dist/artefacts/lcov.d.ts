import { CoverageMap } from '../types';
/**
 * Parses an LCOV coverage file into a map of workspace-relative file paths
 * to the set of line numbers that were executed at least once.
 *
 * LCOV is produced by Istanbul/nyc (JavaScript), lcov (C/C++),
 * and pytest-cov (`--cov-report=lcov`).
 *
 * SF: paths are resolved using disk-existence checks across three candidate
 * locations (LCOV parent dir, LCOV dir, workspace root). See resolveSFPath.
 */
export declare function parseLCOV(filePath: string, workspaceRoot: string): CoverageMap;
/**
 * Merges multiple coverage maps into one.
 * A line is considered covered if it is covered in any of the input maps.
 * Used when multiple coverage files are provided (e.g. monorepo packages).
 */
export declare function mergeCoverageMaps(...maps: CoverageMap[]): CoverageMap;
//# sourceMappingURL=lcov.d.ts.map