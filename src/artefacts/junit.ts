import * as fs from 'fs'
import * as xml2js from 'xml2js'
import { TestResult } from '../types'

const MAX_JUNIT_FILE_BYTES = 50 * 1024 * 1024 // 50 MB

/**
 * Parses a JUnit XML file (standard `<testsuites>` or bare `<testsuite>` root)
 * into a flat list of test results.
 *
 * Compatible with output from Jest (`--reporters=jest-junit`), pytest (`--junit-xml`),
 * Maven Surefire, Gradle, Go (`go-junit-report`), and xUnit (.NET).
 */
export async function parseJUnitXML(filePath: string): Promise<TestResult[]> {
  const stat = fs.statSync(filePath)
  if (stat.size > MAX_JUNIT_FILE_BYTES) {
    throw new Error(
      `JUnit file exceeds size limit (${Math.round(stat.size / 1024 / 1024)} MB > 50 MB): ${filePath}`
    )
  }
  const content = fs.readFileSync(filePath, 'utf8')
  const parsed = await xml2js.parseStringPromise(content, { explicitArray: true })

  const results: TestResult[] = []
  // Support both <testsuites><testsuite> and bare <testsuite> as root element
  const topSuites = parsed.testsuites?.testsuite ?? (parsed.testsuite ? [parsed.testsuite] : [])

  for (const tc of collectTestCases(topSuites.flat())) {
    const attrs = (tc.$ ?? {}) as Record<string, string>
    const failure = tc.failure as unknown[] | undefined
    const error = tc.error as unknown[] | undefined
    const skipped = tc.skipped as unknown[] | undefined
    const failed = (failure?.length ?? 0) > 0 || (error?.length ?? 0) > 0

    results.push({
      name: attrs.name ?? 'unknown',
      classname: attrs.classname ?? '',
      file: attrs.file,
      status: failed ? 'failed' : (skipped?.length ?? 0) > 0 ? 'skipped' : 'passed',
      duration: attrs.time ? parseFloat(attrs.time) : undefined,
      errorMessage: failed
        ? (extractErrorMessage(failure) ?? extractErrorMessage(error))
        : undefined,
    })
  }

  return results
}

function collectTestCases(suites: unknown[]): Record<string, unknown>[] {
  const cases: Record<string, unknown>[] = []
  for (const suite of suites) {
    const s = suite as Record<string, unknown>
    for (const tc of (s.testcase ?? []) as Record<string, unknown>[]) {
      cases.push(tc)
    }
    if (Array.isArray(s.testsuite)) {
      cases.push(...collectTestCases((s.testsuite as unknown[]).flat()))
    }
  }
  return cases
}

function extractErrorMessage(elements: unknown[] | undefined): string | undefined {
  const item = elements?.[0]
  if (item === undefined || item === null) return undefined
  if (typeof item === 'string') return item
  if (typeof item === 'object') {
    const obj = item as Record<string, unknown>
    if (typeof obj._ === 'string') return obj._
    const msg = (obj.$ as Record<string, unknown> | undefined)?.message
    if (typeof msg === 'string') return msg
  }
  return undefined
}
