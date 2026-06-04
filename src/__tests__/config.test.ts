/**
 * Tests for src/config.ts — config loading and validation.
 *
 * loadConfig() is tested by writing small YAML files to temp paths.
 * Validation rejection tests use the internal validateConfig behaviour
 * by passing bad YAML through loadConfig().
 *
 * Coverage:
 *   * Unknown top-level keys are rejected
 *   * Unknown nested keys (rules, crew, inputs, output, risk) are rejected
 *   * Typos in rule names are caught (e.g. failOnTestFailrue)
 *   * Valid configs load and merge over defaults
 *   * Missing file returns defaults
 */
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { loadConfig } from '../config'

let tmpFiles: string[] = []

function writeTmpYaml(content: string): string {
  const file = path.join(os.tmpdir(), `config-${Math.random().toString(36).slice(2)}.yml`)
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

describe('loadConfig', () => {
  it('returns defaults when file does not exist', () => {
    const cfg = loadConfig('/nonexistent/path/config.yml')
    expect(cfg.version).toBe(1)
    expect(cfg.mode).toBe('report-only')
    expect(cfg.rules.failOnTestFailure).toBe(true)
  })

  it('merges user values over defaults', () => {
    const cfg = loadConfig(writeTmpYaml('version: 1\nmode: block-on-red\n'))
    expect(cfg.mode).toBe('block-on-red')
    expect(cfg.rules.failOnTestFailure).toBe(true) // still from default
  })

  it('rejects unknown top-level key', () => {
    expect(() => loadConfig(writeTmpYaml('version: 1\nunknownKey: true\n'))).toThrow(
      "Unknown config key 'unknownKey'"
    )
  })

  it('rejects unknown rules key (catches typos like failOnTestFailrue)', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\nrules:\n  failOnTestFailrue: true\n'))
    ).toThrow("Unknown config key 'rules.failOnTestFailrue'")
  })

  it('rejects unknown rules key (warnOnWeakAssertion vs warnOnWeakAssertions)', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\nrules:\n  warnOnWeakAssertion: true\n'))
    ).toThrow("Unknown config key 'rules.warnOnWeakAssertion'")
  })

  it('rejects unknown crew key (catches typos like eanbled)', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\ncrew:\n  eanbled: true\n'))
    ).toThrow("Unknown config key 'crew.eanbled'")
  })

  it('rejects unknown crew specialist key', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\ncrew:\n  changeAndRiskMapper:\n    eanbled: true\n'))
    ).toThrow("Unknown config key 'crew.changeAndRiskMapper.eanbled'")
  })

  it('rejects unknown inputs key', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\ninputs:\n  testResult: {}\n'))
    ).toThrow("Unknown config key 'inputs.testResult'")
  })

  it('rejects unknown inputs.testResults key', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\ninputs:\n  testResults:\n    xunit: []\n'))
    ).toThrow("Unknown config key 'inputs.testResults.xunit'")
  })

  it('rejects unknown inputs.coverage key', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\ninputs:\n  coverage:\n    opencover: []\n'))
    ).toThrow("Unknown config key 'inputs.coverage.opencover'")
  })

  it('rejects unknown output key', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\noutput:\n  xml: out.xml\n'))
    ).toThrow("Unknown config key 'output.xml'")
  })

  it('rejects unknown risk key', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\nrisk:\n  blockedPaths: []\n'))
    ).toThrow("Unknown config key 'risk.blockedPaths'")
  })

  it('accepts a fully valid config with nested keys', () => {
    const yaml = [
      'version: 1',
      'mode: block-on-red',
      'rules:',
      '  failOnTestFailure: true',
      '  minimumChangedLineCoverage: 80',
      'crew:',
      '  enabled: false',
      '  provider: openai',
      '  changeAndRiskMapper:',
      '    enabled: false',
      'inputs:',
      '  testResults:',
      '    junit:',
      '      - reports/**/*.xml',
      '  coverage:',
      '    lcov:',
      '      - coverage/lcov.info',
      'output:',
      '  markdown: report.md',
      'risk:',
      '  criticalPaths:',
      '    - src/auth/**',
    ].join('\n')
    expect(() => loadConfig(writeTmpYaml(yaml))).not.toThrow()
  })

  it('rejects unsupported version', () => {
    expect(() => loadConfig(writeTmpYaml('version: 99\n'))).toThrow('Unsupported config version')
  })

  it('rejects invalid mode', () => {
    expect(() => loadConfig(writeTmpYaml('version: 1\nmode: strict\n'))).toThrow("Invalid mode 'strict'")
  })

  it('rejects invalid coverage threshold (out of range)', () => {
    expect(() =>
      loadConfig(writeTmpYaml('version: 1\nrules:\n  minimumChangedLineCoverage: 150\n'))
    ).toThrow('minimumChangedLineCoverage')
  })

  it('rejects invalid crew provider', () => {
    expect(() =>
      loadConfig(writeTmpYaml("version: 1\ncrew:\n  provider: gemini\n"))
    ).toThrow("crew.provider must be 'openai' or 'anthropic'")
  })
})
