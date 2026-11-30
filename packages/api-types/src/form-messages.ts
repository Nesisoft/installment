import { z } from './zod';

/**
 * Zod's settings for code that runs in a browser or on a phone — the console
 * and the apps. Call once at start-up. Zod's configuration is global to the
 * process, so a library, or the API (which returns issues to developers),
 * should not call this.
 *
 * - **Plain words** for Zod's built-in messages, which are written for
 *   developers ("Invalid input: expected string, received undefined") where
 *   a person filling in a form needs "Required" ({@link formZodMessage}). A
 *   message a schema sets itself always wins. Read when a message is made, so
 *   calling this after the schemas exist is fine.
 * - **No eval**, for any schema an app builds itself. This package's own
 *   schemas are already built that way (see ./zod.ts); the setting has to be
 *   in place before a schema is built, which start-up code is too late for.
 */
export function configureZodForApps(): void {
  z.config({ jitless: true, customError: formZodMessage });
}

/** The wording itself, exported for its test. */
export const formZodMessage: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined || issue.input === null ? 'Required' : undefined;
    case 'too_small': {
      const min = Number(issue.minimum);
      switch (issue.origin) {
        case 'string':
          return min <= 1 ? 'Required' : `Use at least ${min} characters`;
        case 'number':
        case 'int':
        case 'bigint':
          return issue.inclusive === false ? `Must be more than ${min}` : `Must be at least ${min}`;
        case 'array':
        case 'set':
          return `Add at least ${min}`;
        default:
          return undefined;
      }
    }
    case 'too_big': {
      const max = Number(issue.maximum);
      switch (issue.origin) {
        case 'string':
          return `Use at most ${max} characters`;
        case 'number':
        case 'int':
        case 'bigint':
          return issue.inclusive === false ? `Must be less than ${max}` : `Must be at most ${max}`;
        case 'array':
        case 'set':
          return `No more than ${max}`;
        default:
          return undefined;
      }
    }
    case 'invalid_format':
      switch (issue.format) {
        case 'email':
          return 'Enter a valid email address';
        case 'url':
          return 'Enter a valid web address';
        case 'date':
        case 'datetime':
          return 'Enter a valid date';
        default:
          return 'Check the format';
      }
    case 'invalid_value':
      return 'Choose one of the options';
    case 'not_multiple_of':
      return `Must be a multiple of ${issue.divisor}`;
    default:
      return undefined;
  }
};
