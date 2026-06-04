/** Max character limit for user-supplied instructions. Prevents prompt bloat. */
export declare const MAX_INSTRUCTIONS_LENGTH = 500;
/**
 * Redacts known secret patterns from `content` before it is included in any
 * LLM prompt. Each regex is reset before use (they carry `/g` state).
 *
 * Best-effort only — coverage is limited to the patterns listed above.
 * The patterns do not cover all possible secret formats. Secrets should not
 * appear in source code in the first place; this is a last-ditch guard against
 * accidental leakage via env-var echoes or debug output in test artefacts.
 */
export declare function scrubSecrets(content: string): string;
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
export declare function validateInstructions(raw: unknown): string;
//# sourceMappingURL=security.d.ts.map