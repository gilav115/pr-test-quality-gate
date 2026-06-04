/**
 * Tests for src/artefacts/junit.ts — JUnit XML parser.
 *
 * Each test writes a small XML string to a temp file in os.tmpdir() and
 * passes the path to parseJUnitXML(). Temp files are cleaned up in afterEach.
 * No mocks are used — the real xml2js parser runs against real temp files,
 * verifying the full parsing path end-to-end.
 *
 * Helper:
 *   writeTmp(content) — writes content to a randomly-named temp file and
 *   registers it for cleanup. Returns the absolute file path.
 *
 * Coverage:
 *   * Standard <testsuites> root with passed, failed, and skipped entries
 *   * Bare <testsuite> root (no wrapping <testsuites>)
 *   * Optional file attribute on <testcase>
 *   * Empty suite returns empty array
 *   * <error> element sets status to failed and captures errorMessage
 *   * Malformed XML rejects with an error
 */
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { parseJUnitXML } from '../junit'

// Writes a temp file and returns its path. Cleaned up after each test.
let tmpFiles: string[] = []

function writeTmp(content: string): string {
  const file = path.join(os.tmpdir(), `junit-${Math.random().toString(36).slice(2)}.xml`)
  fs.writeFileSync(file, content, 'utf8')
  tmpFiles.push(file)
  return file
}

afterEach(() => {
  for (const f of tmpFiles) {
    try { fs.unlinkSync(f) } catch { /* already gone */ }
  }
  tmpFiles = []
})

describe('parseJUnitXML', () => {
  it('parses a standard <testsuites> root with passing, failing, and skipped tests', async () => {
    const xml = `<?xml version="1.0"?>
<testsuites>
  <testsuite name="PaymentSpec">
    <testcase name="validates amount" classname="PaymentSpec" time="0.1"/>
    <testcase name="rejects negative" classname="PaymentSpec" time="0.05">
      <failure>Expected positive</failure>
    </testcase>
    <testcase name="handles zero" classname="PaymentSpec">
      <skipped/>
    </testcase>
  </testsuite>
</testsuites>`

    const results = await parseJUnitXML(writeTmp(xml))
    expect(results).toHaveLength(3)

    const passed = results.filter((r) => r.status === 'passed')
    const failed = results.filter((r) => r.status === 'failed')
    const skipped = results.filter((r) => r.status === 'skipped')

    expect(passed).toHaveLength(1)
    expect(failed).toHaveLength(1)
    expect(skipped).toHaveLength(1)
    expect(failed[0].name).toBe('rejects negative')
    expect(failed[0].classname).toBe('PaymentSpec')
  })

  it('parses a bare <testsuite> root (no wrapping <testsuites>)', async () => {
    const xml = `<?xml version="1.0"?>
<testsuite name="AuthSpec">
  <testcase name="logs in" classname="AuthSpec" time="0.2"/>
</testsuite>`

    const results = await parseJUnitXML(writeTmp(xml))
    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('passed')
    expect(results[0].duration).toBeCloseTo(0.2)
  })

  it('captures the file attribute when present', async () => {
    const xml = `<?xml version="1.0"?>
<testsuites>
  <testsuite>
    <testcase name="test" classname="Foo" file="src/foo.test.ts"/>
  </testsuite>
</testsuites>`

    const results = await parseJUnitXML(writeTmp(xml))
    expect(results[0].file).toBe('src/foo.test.ts')
  })

  it('returns an empty array for a suite with no testcases', async () => {
    const xml = `<?xml version="1.0"?><testsuites><testsuite name="Empty"/></testsuites>`
    const results = await parseJUnitXML(writeTmp(xml))
    expect(results).toHaveLength(0)
  })

  it('captures errorMessage from <error> element', async () => {
    const xml = `<?xml version="1.0"?>
<testsuites>
  <testsuite>
    <testcase name="crashes" classname="Foo">
      <error>Unexpected null</error>
    </testcase>
  </testsuite>
</testsuites>`

    const results = await parseJUnitXML(writeTmp(xml))
    expect(results[0].status).toBe('failed')
    expect(results[0].errorMessage).toBe('Unexpected null')
  })

  it('throws on malformed XML', async () => {
    const file = writeTmp('<not valid xml')
    await expect(parseJUnitXML(file)).rejects.toThrow()
  })
})
