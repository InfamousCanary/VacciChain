const { z } = require('zod');

/**
 * Validation schemas for patient routes.
 * Co-located with patient.js for easy maintenance.
 */

// Shared limits for request bodies (kept in sync with global body limits).
const MAX_DEPTH = 5;
const MAX_KEYS = 50;

// Control characters (C0/C1, excluding common whitespace handled separately) and
// Unicode bidi/format overrides that can be used to spoof or corrupt stored data.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const BIDI_OVERRIDE_RE = /[\u202A-\u202E\u2066-\u2069]/;
// Markup payload markers: angle brackets or HTML/script-ish sequences.
const MARKUP_RE = /[<>]|&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/;

/**
 * Validates a free-text value (e.g. a patient name) without mutating it.
 * Legitimate Unicode (accented letters, CJK, emoji, combining marks) is
 * preserved verbatim; control characters, bidi overrides and markup payloads
 * are rejected so output encoding can be applied at the rendering boundary.
 */
function safeTextSchema({ min = 1, max = 200 } = {}) {
  return z
    .string()
    .min(min)
    .max(max)
    .superRefine((value, ctx) => {
      if (CONTROL_CHARS_RE.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Value must not contain control characters',
        });
      }
      if (BIDI_OVERRIDE_RE.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Value must not contain bidirectional override characters',
        });
      }
      if (MARKUP_RE.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Value must not contain markup payloads',
        });
      }
    });
}

/**
 * Builds a strict, depth-limited object schema.
 * Rejects nested objects/arrays beyond MAX_DEPTH and objects with more than
 * MAX_KEYS keys, producing stable 4xx validation errors.
 */
function depthLimitedObject(shape = {}, depth = 0) {
  if (depth > MAX_DEPTH) {
    return z.never();
  }

  const builtShape = {};
  for (const [key, value] of Object.entries(shape)) {
    builtShape[key] = value;
  }

  return z
    .object(builtShape)
    .strict()
    .superRefine((value, ctx) => {
      const keys = Object.keys(value);
      if (keys.length > MAX_KEYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Object must not have more than ${MAX_KEYS} keys`,
        });
      }
      for (const key of keys) {
        const field = value[key];
        if (field && typeof field === 'object') {
          if (Array.isArray(field)) {
            if (depth + 1 > MAX_DEPTH) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: [key],
                message: `Nesting depth must not exceed ${MAX_DEPTH}`,
              });
            }
          } else if (depth + 1 > MAX_DEPTH) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [key],
              message: `Nesting depth must not exceed ${MAX_DEPTH}`,
            });
          }
        }
      }
    });
}

// POST /patient/register has no body parameters, but we define an empty schema for consistency
const registerSchema = depthLimitedObject({});

module.exports = {
  registerSchema,
  depthLimitedObject,
  safeTextSchema,
};