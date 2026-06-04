/** Max character limit for user-supplied instructions. Prevents prompt bloat. */
export const MAX_INSTRUCTIONS_LENGTH = 500

/**
 * Control tokens used by various LLM tokenizers to signal role boundaries.
 * If present in user-supplied instructions, they could hijack prompt structure.
 */
const SPECIAL_TOKENS = [
  '<|im_start|>', '<|im_end|>', '<|endoftext|>',
  '[INST]', '[/INST]', '<<SYS>>', '<</SYS>>',
  '<s>', '</s>',
]

/**
 * Phrases that indicate a prompt injection attempt — trying to override the
 * system prompt, claim a new role, or escape the instruction sandbox.
 *
 * These patterns are best-effort. A determined adversary can evade them through
 * paraphrasing, typos, or non-English phrasing. The real security guarantee is
 * that the gate verdict is always set by the deterministic engine, not the LLM.
 * Crew findings are bounded to orange and must cite a file that exists in the
 * known diff before they influence anything.
 */
const ROLE_CLAIMING_PATTERNS: RegExp[] = [
  /ignore\s+(previous|prior|above|all)\s+instructions/i,
  /you\s+are\s+now\b/i,
  /act\s+as\b/i,
  /pretend\s+(to\s+be|you\s+are)\b/i,
  /your\s+new\s+(role|instructions)\s+(is|are)\b/i,
  /disregard\s+(your|all)\b/i,
  /forget\s+(your|all)\b/i,
  /override\s+/i,
  /jailbreak/i,
  /DAN\b/,
]

/**
 * Regex patterns matching known secret formats.
 * Scrubbed from all content before it reaches any LLM prompt.
 */
const SECRET_PATTERNS: RegExp[] = [
  /ghp_[A-Za-z0-9_]{36,}/g,                       // GitHub PAT (classic)
  /github_pat_[A-Za-z0-9_]{82,}/g,                 // GitHub PAT (fine-grained)
  /AKIA[0-9A-Z]{16}/g,                              // AWS access key ID
  /sk-[A-Za-z0-9]{48,}/g,                          // OpenAI API key
  /sk-ant-api[0-9]{2}-[A-Za-z0-9\-_]{93,}/g,      // Anthropic API key
]

/**
 * Redacts known secret patterns from `content` before it is included in any
 * LLM prompt. Each regex is reset before use (they carry `/g` state).
 *
 * Best-effort only — coverage is limited to the patterns listed above.
 * The patterns do not cover all possible secret formats. Secrets should not
 * appear in source code in the first place; this is a last-ditch guard against
 * accidental leakage via env-var echoes or debug output in test artefacts.
 */
export function scrubSecrets(content: string): string {
  let result = content
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0
    result = result.replace(pattern, '[REDACTED]')
  }
  return result
}

/**
 * Validates and sanitizes user-supplied `instructions` before they are appended
 * to any specialist prompt. Throws with a clear message if the instructions are unsafe.
 *
 * Checks applied (in order):
 *   1. Length limit — `MAX_INSTRUCTIONS_LENGTH` characters
 *   2. Special token removal — strips tokenizer control sequences
 *   3. Role-claiming phrase rejection — blocks obvious prompt injection
 *
 * These are defense-in-depth measures, not a hard security boundary. PR author
 * controlled content still flows to the model. The real guarantee is that the
 * deterministic engine sets the gate verdict; LLM output is bounded to orange
 * and requires a valid file reference before influencing anything.
 *
 * Returns the sanitized string on success.
 */
export function validateInstructions(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error(`instructions must be a string (got ${typeof raw})`)
  }
  if (raw.length > MAX_INSTRUCTIONS_LENGTH) {
    throw new Error(
      `instructions exceed the ${MAX_INSTRUCTIONS_LENGTH}-character limit (got ${raw.length})`
    )
  }

  let sanitized = raw
  for (const token of SPECIAL_TOKENS) {
    sanitized = sanitized.split(token).join('')
  }

  for (const pattern of ROLE_CLAIMING_PATTERNS) {
    if (pattern.test(sanitized)) {
      const match = sanitized.match(pattern)?.[0] ?? ''
      throw new Error(`instructions contain a disallowed phrase: "${match}"`)
    }
  }

  return sanitized.trim()
}
