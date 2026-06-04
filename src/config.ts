import * as fs from 'fs'
import * as yaml from 'js-yaml'
import * as core from '@actions/core'
import { Config } from './types'

const DEFAULTS: Config = {
  version: 1,
  mode: 'report-only',
  inputs: {
    testResults: {},
    coverage: {},
    requirements: [],
    testFiles: [
      '**/*.test.ts',
      '**/*.spec.ts',
      '**/*.test.js',
      '**/*.spec.js',
      'tests/**/*.py',
      '**/*_test.go',
      '**/*Test.java',
    ],
  },
  risk: {
    criticalPaths: [],
    ignorePaths: ['docs/**', '**/*.md', '**/*.json', '**/*.yml', '**/*.yaml', 'dist/**'],
  },
  rules: {
    failOnTestFailure: true,
    failOnMissingTestResults: false,
    failOnMissingCoverage: false,
    requireTestEvidenceForProductionChanges: true,
    warnOnWeakAssertions: true,
    warnOnPoorTestability: true,
    minimumChangedLineCoverage: null,
    missingCoverageWithThreshold: 'warn',
  },
  crew: {
    enabled: false,
    provider: 'openai',
    defaultModel: 'gpt-4o-mini',
    changeAndRiskMapper: { enabled: true },
    testEvidenceAnalyst: { enabled: true },
    codeAndTestQualityReviewer: { enabled: true },
  },
  output: {
    markdown: 'test-quality-report.md',
    json: 'test-quality-report.json',
    prComment: false,
    prCommentUpdateExisting: true,
  },
}

const KNOWN_KEYS = new Set(['version', 'mode', 'inputs', 'risk', 'rules', 'crew', 'output'])
const KNOWN_RULES_KEYS = new Set([
  'failOnTestFailure', 'failOnMissingTestResults', 'failOnMissingCoverage',
  'requireTestEvidenceForProductionChanges', 'warnOnWeakAssertions', 'warnOnPoorTestability',
  'minimumChangedLineCoverage', 'missingCoverageWithThreshold',
])
const KNOWN_CREW_KEYS = new Set([
  'enabled', 'provider', 'defaultModel',
  'changeAndRiskMapper', 'testEvidenceAnalyst', 'codeAndTestQualityReviewer',
])
const KNOWN_SPECIALIST_KEYS = new Set(['enabled', 'provider', 'model', 'instructions'])
const KNOWN_INPUTS_KEYS = new Set(['testResults', 'coverage', 'requirements', 'testFiles'])
const KNOWN_TEST_RESULTS_KEYS = new Set(['junit'])
const KNOWN_COVERAGE_KEYS = new Set(['lcov', 'cobertura', 'jacoco'])
const KNOWN_OUTPUT_KEYS = new Set(['markdown', 'json', 'prComment', 'prCommentUpdateExisting'])
const KNOWN_RISK_KEYS = new Set(['criticalPaths', 'ignorePaths'])
const VALID_MODES = new Set(['report-only', 'block-on-red', 'block-on-orange'])
const VALID_PROVIDERS = new Set(['openai', 'anthropic'])
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function rejectUnknown(obj: Record<string, unknown>, known: Set<string>, prefix: string): void {
  for (const key of Object.keys(obj)) {
    if (!known.has(key)) {
      throw new Error(
        `Unknown config key '${prefix}.${key}'. Valid keys: ${[...known].join(', ')}`
      )
    }
  }
}

function validateConfig(raw: Record<string, unknown>): void {
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.has(key)) {
      throw new Error(`Unknown config key '${key}'. Valid keys: ${[...KNOWN_KEYS].join(', ')}`)
    }
  }

  if (raw.version !== undefined && raw.version !== 1) {
    throw new Error(`Unsupported config version ${String(raw.version)}. Expected: 1`)
  }

  if (raw.mode !== undefined && !VALID_MODES.has(raw.mode as string)) {
    throw new Error(`Invalid mode '${String(raw.mode)}'. Valid: ${[...VALID_MODES].join(', ')}`)
  }

  if (raw.rules !== undefined && typeof raw.rules === 'object' && raw.rules !== null) {
    rejectUnknown(raw.rules as Record<string, unknown>, KNOWN_RULES_KEYS, 'rules')
  }

  if (raw.risk !== undefined && typeof raw.risk === 'object' && raw.risk !== null) {
    rejectUnknown(raw.risk as Record<string, unknown>, KNOWN_RISK_KEYS, 'risk')
  }

  if (raw.output !== undefined && typeof raw.output === 'object' && raw.output !== null) {
    rejectUnknown(raw.output as Record<string, unknown>, KNOWN_OUTPUT_KEYS, 'output')
  }

  if (raw.inputs !== undefined && typeof raw.inputs === 'object' && raw.inputs !== null) {
    const inputs = raw.inputs as Record<string, unknown>
    rejectUnknown(inputs, KNOWN_INPUTS_KEYS, 'inputs')
    if (inputs.testResults !== undefined && typeof inputs.testResults === 'object' && inputs.testResults !== null) {
      rejectUnknown(inputs.testResults as Record<string, unknown>, KNOWN_TEST_RESULTS_KEYS, 'inputs.testResults')
    }
    if (inputs.coverage !== undefined && typeof inputs.coverage === 'object' && inputs.coverage !== null) {
      rejectUnknown(inputs.coverage as Record<string, unknown>, KNOWN_COVERAGE_KEYS, 'inputs.coverage')
    }
  }

  if (raw.crew !== undefined) {
    const crew = raw.crew as Record<string, unknown>
    rejectUnknown(crew, KNOWN_CREW_KEYS, 'crew')
    if (crew.provider !== undefined && !VALID_PROVIDERS.has(crew.provider as string)) {
      throw new Error(`crew.provider must be 'openai' or 'anthropic' (got ${String(crew.provider)})`)
    }
    for (const specialist of ['changeAndRiskMapper', 'testEvidenceAnalyst', 'codeAndTestQualityReviewer']) {
      const s = crew[specialist] as Record<string, unknown> | undefined
      if (s !== undefined && typeof s === 'object' && s !== null) {
        rejectUnknown(s, KNOWN_SPECIALIST_KEYS, `crew.${specialist}`)
        if (s.provider !== undefined && !VALID_PROVIDERS.has(s.provider as string)) {
          throw new Error(`crew.${specialist}.provider must be 'openai' or 'anthropic' (got ${String(s.provider)})`)
        }
      }
    }
  }

  if (raw.rules !== undefined) {
    const rules = raw.rules as Record<string, unknown>

    const threshold = rules.minimumChangedLineCoverage
    if (threshold !== undefined && threshold !== null) {
      const n = Number(threshold)
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        throw new Error(
          `rules.minimumChangedLineCoverage must be a number between 0 and 100 (got ${String(threshold)})`
        )
      }
    }

    const policy = rules.missingCoverageWithThreshold
    if (policy !== undefined && policy !== 'fail' && policy !== 'warn') {
      throw new Error(
        `rules.missingCoverageWithThreshold must be 'fail' or 'warn' (got ${String(policy)})`
      )
    }

    for (const boolKey of ['failOnTestFailure', 'failOnMissingTestResults', 'failOnMissingCoverage',
      'requireTestEvidenceForProductionChanges', 'warnOnWeakAssertions', 'warnOnPoorTestability'] as const) {
      const val = rules[boolKey]
      if (val !== undefined && typeof val !== 'boolean') {
        throw new Error(`rules.${boolKey} must be true or false (got ${String(val)})`)
      }
    }
  }

  for (const arrayKey of ['testFiles', 'requirements'] as const) {
    const arr = (raw.inputs as Record<string, unknown> | undefined)?.[arrayKey]
    if (arr !== undefined && (!Array.isArray(arr) || arr.some((v) => typeof v !== 'string'))) {
      throw new Error(`inputs.${arrayKey} must be an array of strings`)
    }
  }

  for (const pathKey of ['criticalPaths', 'ignorePaths'] as const) {
    const arr = (raw.risk as Record<string, unknown> | undefined)?.[pathKey]
    if (arr !== undefined && (!Array.isArray(arr) || arr.some((v) => typeof v !== 'string'))) {
      throw new Error(`risk.${pathKey} must be an array of strings`)
    }
  }
}

/**
 * Loads the user's config file and merges it over the defaults.
 * If the file does not exist, returns the defaults unchanged.
 * Arrays in the user config replace (not extend) the corresponding default arrays.
 */
export function loadConfig(configPath: string): Config {
  if (!fs.existsSync(configPath)) {
    core.info(`No config file found at ${configPath} — using defaults`)
    return DEFAULTS
  }

  const raw = yaml.load(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>
  validateConfig(raw)
  return deepMerge(DEFAULTS, raw as Partial<Config>) as Config
}

/**
 * Recursively merges `override` into `base`.
 * Arrays in `override` replace the corresponding array in `base` entirely —
 * they are not concatenated — so user-supplied pattern lists are exact, not additive.
 */
function deepMerge(base: unknown, override: unknown): unknown {
  if (override === null || override === undefined) return base
  if (typeof base !== 'object' || typeof override !== 'object') return override
  if (Array.isArray(override)) return override

  const result = { ...(base as Record<string, unknown>) }
  for (const key of Object.keys(override as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue
    const overrideVal = (override as Record<string, unknown>)[key]
    const baseVal = result[key]
    result[key] = deepMerge(baseVal, overrideVal)
  }
  return result
}
