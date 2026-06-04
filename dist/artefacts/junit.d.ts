import { TestResult } from '../types';
/**
 * Parses a JUnit XML file (standard `<testsuites>` or bare `<testsuite>` root)
 * into a flat list of test results.
 *
 * Compatible with output from Jest (`--reporters=jest-junit`), pytest (`--junit-xml`),
 * Maven Surefire, Gradle, Go (`go-junit-report`), and xUnit (.NET).
 */
export declare function parseJUnitXML(filePath: string): Promise<TestResult[]>;
//# sourceMappingURL=junit.d.ts.map