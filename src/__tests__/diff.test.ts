/**
 * Tests for the classifyFile helper in src/diff.ts.
 *
 * classifyFile is a pure function — no mocks, no filesystem access.
 * It takes a filename and two glob arrays (testFilePatterns, ignorePatterns)
 * and returns one of: 'production' | 'test' | 'config' | 'docs' | 'unknown'.
 *
 * Evaluation order (first match wins):
 *   1. ignorePaths  → 'docs'
 *   2. testFiles    → 'test'
 *   3. Config extensions (yml, yaml, json, toml, ini, env)  → 'config'
 *   4. Doc extensions (md, txt, rst, adoc)  → 'docs'
 *   5. Fallback  → 'production'
 *
 * Coverage:
 *   * ignorePaths glob match → docs
 *   * test pattern match → test
 *   * config extension match → config
 *   * doc extension match → docs
 *   * fallback → production
 *   * ignorePaths takes priority over testFilePatterns
 *   * empty pattern arrays fall back to extension checks
 */
import { classifyFile } from '../diff'

const TEST_PATTERNS = ['**/*.test.ts', '**/*.spec.ts', '**/*.test.js', '**/*_test.go', '**/*Test.java']
const IGNORE_PATTERNS = ['docs/**', '**/*.md']

describe('classifyFile', () => {
  describe('ignorePaths → docs', () => {
    it('matches docs/** glob', () => {
      expect(classifyFile('docs/api-reference.html', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('docs')
    })

    it('matches **/*.md glob', () => {
      expect(classifyFile('src/NOTES.md', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('docs')
    })

    it('takes priority over test patterns', () => {
      // A file under docs/ that also looks like a test file → docs wins
      const ignoreWithDocs = ['docs/**']
      expect(classifyFile('docs/integration.test.ts', TEST_PATTERNS, ignoreWithDocs)).toBe('docs')
    })
  })

  describe('test file patterns → test', () => {
    it('matches *.test.ts', () => {
      expect(classifyFile('src/auth/login.test.ts', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('test')
    })

    it('matches *.spec.ts', () => {
      expect(classifyFile('src/auth/login.spec.ts', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('test')
    })

    it('matches *.test.js', () => {
      expect(classifyFile('lib/helper.test.js', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('test')
    })

    it('matches Go _test.go convention', () => {
      expect(classifyFile('pkg/auth/login_test.go', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('test')
    })

    it('matches Java Test.java convention', () => {
      expect(classifyFile('src/test/java/LoginTest.java', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('test')
    })
  })

  describe('config extensions → config', () => {
    it('classifies .yml as config', () => {
      expect(classifyFile('.github/workflows/ci.yml', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('config')
    })

    it('classifies .json as config', () => {
      expect(classifyFile('package.json', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('config')
    })

    it('classifies .toml as config', () => {
      expect(classifyFile('Cargo.toml', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('config')
    })

    it('classifies .env as config', () => {
      expect(classifyFile('.env', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('config')
    })
  })

  describe('doc extensions → docs', () => {
    it('classifies .txt as docs', () => {
      expect(classifyFile('CHANGELOG.txt', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('docs')
    })

    it('classifies .rst as docs', () => {
      expect(classifyFile('docs/index.rst', TEST_PATTERNS, [])).toBe('docs')
    })

    it('classifies .adoc as docs', () => {
      expect(classifyFile('README.adoc', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('docs')
    })
  })

  describe('fallback → production', () => {
    it('classifies TypeScript source as production', () => {
      expect(classifyFile('src/auth/login.ts', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('production')
    })

    it('classifies Python source as production', () => {
      expect(classifyFile('app/models/user.py', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('production')
    })

    it('classifies Go source as production', () => {
      expect(classifyFile('pkg/auth/login.go', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('production')
    })

    it('classifies Java source as production', () => {
      expect(classifyFile('src/main/java/Login.java', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('production')
    })
  })

  describe('edge cases', () => {
    it('returns production when no patterns are configured', () => {
      expect(classifyFile('src/auth.ts', [], [])).toBe('production')
    })

    it('matches nested paths correctly with ** globs', () => {
      expect(classifyFile('a/b/c/deep.test.ts', TEST_PATTERNS, IGNORE_PATTERNS)).toBe('test')
    })
  })
})
