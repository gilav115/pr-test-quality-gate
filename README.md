# PR Test Quality Gate

**Ship fast. Ship with confidence.**

A lightweight gateway that sits on every pull request and tells you, with evidence, whether the change is safe to merge. Not a linter, not a coverage badge. A confidence signal grounded in what your tests actually prove about the code that actually changed.

### How it works

1. **Collect** reads your test results and coverage from the CI run
2. **Map** identifies which production files changed and finds related test evidence for each one
3. **Score** computes an evidence score per file from passing tests, coverage data, and risk signals
4. **Decide** applies your policy rules and emits a verdict with a precise reason attached

| | Meaning |
|---|---|
| 🟢 **Green** | Evidence supports adequate testing for the change |
| 🟡 **Orange** | Evidence is incomplete or uncertain; the exact gap is attached |
| 🔴 **Red** | A blocking rule failed (test failures, coverage below threshold) |

Orange is the most actionable status. It tells reviewers *what* is uncertain and *where*, not just "something failed."

## Quick start

Run your tests first (producing a JUnit XML report), then add the gate step. JUnit XML is a standard format supported by virtually every test runner across all languages.

```yaml
# .github/workflows/test-quality.yml
name: Test Quality Gate

on:
  pull_request:

jobs:
  quality-gate:
    runs-on: ubuntu-latest

    permissions:
      contents: read
      pull-requests: read

    steps:
      - uses: actions/checkout@v4

      # Replace with your language's test command.
      # Jest:    npm test -- --reporters=jest-junit
      # pytest:  pytest --junit-xml=reports/results.xml
      # Go:      go test ./... | go-junit-report > reports/results.xml
      # Maven:   mvn test  (Surefire writes XML automatically)
      - name: Run tests
        run: npm test -- --reporters=jest-junit
        env:
          JEST_JUNIT_OUTPUT_DIR: ./reports

      - uses: gilav115/pr-test-quality-gate@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

Defaults: test failures turn the gate red; everything else is informational. No config file needed to start.

## Configuration

Create `.github/test-quality-gate.yml` to customise behaviour. All keys are optional.

```yaml
version: 1

mode: block-on-red          # report-only | block-on-red | block-on-orange

inputs:
  testResults:
    junit:
      - reports/**/*.xml    # glob, relative to repo root

  coverage:
    # LCOV is a standard coverage file format produced by Jest, pytest-cov,
    # Istanbul/nyc, and most other coverage tools (enable with --coverage flag).
    lcov:
      - coverage/lcov.info

rules:
  failOnTestFailure: true
  minimumChangedLineCoverage: 80    # % of changed lines; omit to disable

risk:
  criticalPaths:
    - 'src/auth/**'         # raises evidence bar for these paths
    - 'src/payments/**'
  ignorePaths:
    - 'docs/**'
    - '**/*.md'
```

See [`.github/examples/`](.github/examples/) for complete workflow examples and a full annotated config reference.

### Rule reference

| Rule | Default | Effect |
|------|---------|--------|
| `failOnTestFailure` | `true` | Red when test results contain failures |
| `failOnMissingTestResults` | `false` | Red when configured but no files found |
| `failOnMissingCoverage` | `false` | Red when configured but no files found |
| `requireTestEvidenceForProductionChanges` | `true` | Orange when a production file has no related tests in results |
| `minimumChangedLineCoverage` | `null` | Red when changed-line coverage falls below this % |
| `warnOnWeakAssertions` | `true` | Enables AI crew finding for shallow or missing assertions (crew must be enabled) |
| `warnOnPoorTestability` | `true` | Enables AI crew finding for hard-to-test code patterns (crew must be enabled) |

## Inputs

| Input | Required | Default | Description |
|-------|----------|---------|-------------|
| `github-token` | Yes | `${{ github.token }}` | GitHub token for PR diff access |
| `config` | No | `.github/test-quality-gate.yml` | Path to config file |
| `openai-api-key` | No | | API key for the AI crew (OpenAI) |
| `anthropic-api-key` | No | | API key for the AI crew (Anthropic) |

## Outputs

The action produces two things.

**Verdict.** A plain-text `gate-status` output (`green`, `orange`, or `red`) that works on every platform. No emoji rendering required. The action also exits non-zero when the gate blocks, so any CI system sees the failure through the exit code.

```yaml
      - uses: gilav115/pr-test-quality-gate@v1
        id: gate
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}

      - if: steps.gate.outputs.gate-status == 'red'
        run: echo "Gate is red"
```

**Detailed report.** Three files are written to the workspace after each run. Upload them as a CI artifact so they are accessible from the Actions run page.

```yaml
      - name: Upload quality report
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: test-quality-report
          path: |
            test-quality-report.md
            test-quality-report.json
            test-quality-report.html
```

| Output | Description |
|--------|-------------|
| `gate-status` | `green`, `orange`, or `red` |
| `report-path` | Path to the Markdown report |
| `json-report-path` | Path to the JSON report |
| `html-report-path` | Path to the self-contained HTML report (opens in any browser) |
| `findings-count` | Number of validated findings |

## AI crew (optional)

Three optional AI specialists add qualitative findings on top of the deterministic engine:

* **Change and Risk Mapper** classifies each changed file by risk category (`authentication`, `persistence`, `api-contract`, etc.)
* **Test Evidence Analyst** flags areas where evidence is thin relative to the identified risk
* **Code and Test Quality Reviewer** reads production and test code together; flags shallow mocks, missing edge cases, assertions on implementation details

Enable in config:

```yaml
crew:
  enabled: true
  provider: openai          # openai | anthropic
  defaultModel: gpt-4o-mini
```

Pass the key as a workflow secret:

```yaml
      - uses: gilav115/pr-test-quality-gate@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          openai-api-key: ${{ secrets.OPENAI_API_KEY }}
```

If the crew fails (network error, rate limit, invalid key), the action continues with deterministic results only and logs a warning. The gate verdict is never blocked by a crew failure.

All AI findings must cite an exact file and line range. Findings without a file reference are stripped before the verdict is applied.

## Security

These are defense-in-depth measures. The actual guarantee is that the gate verdict is always set by the deterministic engine. LLM findings are bounded to orange, require a file reference from the known diff, and cannot set the final status on their own.

* **Secret scrubbing (best effort):** known secret patterns (GitHub PATs, AWS key IDs, OpenAI and Anthropic API keys) are redacted before any content reaches an LLM. Coverage is limited to the listed patterns — do not rely on this as a primary control.
* **Instruction validation:** user-supplied `instructions` are length-capped (500 chars), stripped of LLM control tokens, and checked for obvious role-claiming phrases. A determined adversary can evade pattern-based checks; the deterministic engine is the actual enforcement layer.
* **API key masking:** resolved keys are masked in all Actions log output via `core.setSecret`.

## Development

```bash
npm install        # install dependencies
npm test           # run all tests
npm run typecheck  # TypeScript check
npm run build      # compile + bundle to dist/main.js
```

Tests live in `src/**/__tests__/`. The `LLMClient` interface is injectable; tests substitute mocks without hitting real APIs.
