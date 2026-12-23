/**
 * Request validation middleware factory.
 *
 * Creates a middleware that validates part of the request (body, query, or
 * params) against a Zod schema. Strips unknown fields and returns detailed
 * validation errors.
 *
 * @param {Object} schema - A Zod schema object for validation
 * @param {string} [source='body'] - Which request property to validate:
 *   'body', 'query', or 'params'
 *
 * @returns {Function} Express middleware function
 *
 * @example
 * const schema = z.object({
 *   email: z.string().email(),
 *   age: z.number().min(0),
 * });
 * app.post('/users', validate(schema), (req, res) => {
 *   // req.body is now validated and typed
 * });
 *
 * @example
 * const paginationSchema = z.object({
 *   page: z.coerce.number().int().min(1).default(1),
 *   limit: z.coerce.number().int().min(1).max(100).default(20),
 * });
 * app.get('/vaccinations', validate(paginationSchema, 'query'), (req, res) => {
 *   // req.query is now validated and typed
 * });
 *
 * @throws {Error} 400 - Validation failed with detailed error messages
 *
 * @side-effects Modifies req[source] to contain only validated fields
 */
const validate = (schema, source = 'body') => (req, res, next) => {
  try {
    // Validate and normalize strictly according to the Zod schema. Unknown
    // fields are stripped by the schema itself; no HTML stripping or other
    // destructive sanitization is performed here so valid data (Unicode,
    // legitimate names, etc.) reaches storage unchanged. Output encoding is
    // applied at the rendering boundary instead.
    const validated = schema.parse(req[source]);
    req[source] = validated;
    next();
  } catch (err) {
    if (err.issues) {
      return res.status(400).json(buildValidationError(err));
    }
    next(err);
  }
};

/**
 * Query parameter validation middleware factory.
 *
 * Creates a middleware that validates the request query against a Zod schema.
 * Returns the same stable 400 error shape as {@link validate}.
 *
 * @param {Object} schema - A Zod schema object for query validation
 *
 * @returns {Function} Express middleware function
 *
 * @example
 * const schema = boundedPagination();
 * app.get('/items', validateQuery(schema), (req, res) => {
 *   // req.query is now validated and typed
 * });
 *
 * @throws {Error} 400 - Validation failed with detailed error messages
 *
 * @side-effects Replaces req.query with the validated values
 */
const validateQuery = (schema) => (req, res, next) => {
  try {
    const validated = schema.parse(req.query);
    // req.query may be a getter-only property on some Express versions;
    // assign defensively.
    try {
      req.query = validated;
    } catch (assignErr) {
      Object.defineProperty(req, 'query', {
        value: validated,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
    next();
  } catch (err) {
    if (err.issues) {
      return res.status(400).json(buildValidationError(err));
    }
    next(err);
  }
};

/**
 * URL validation middleware factory for webhook and provider URL fields.
 *
 * Validates that the named field in the request source is a URL that passes
 * the SSRF-safe validator (allowlisted scheme/host, no private, loopback,
 * link-local, or metadata address ranges). Returns a stable 400 error shape
 * for forbidden schemes, hosts, and address ranges.
 *
 * @param {string} field - Name of the URL field to validate
 * @param {Object} [options] - Validation options
 * @param {string} [options.source='body'] - Which request property to validate
 * @param {Function} [options.validateUrl] - SSRF-safe URL validator; defaults
 *   to the shared validator from the URL safety module
 *
 * @returns {Function} Express middleware function
 */
const validateUrlField = (field, options = {}) => {
  const { source = 'body', validateUrl } = options;
  const validator = validateUrl || require('../utils/urlSafety').validateUrl;

  return (req, res, next) => {
    const container = req[source];
    if (!container || typeof container !== 'object') {
      return next();
    }
    const value = container[field];
    if (value === undefined || value === null || value === '') {
      return next();
    }
    if (typeof value !== 'string') {
      return res.status(400).json(
        buildValidationError({
          issues: [
            {
              path: [field],
              code: 'invalid_type',
              message: `${field} must be a URL string`,
            },
          ],
        })
      );
    }
    const result = validator(value);
    if (!result || result.ok !== true) {
      const message =
        (result && result.error) || `${field} is not an allowed URL`;
      return res.status(400).json(
        buildValidationError({
          issues: [
            {
              path: [field],
              code: 'custom',
              message,
            },
          ],
        })
      );
    }
    // Store the normalized URL produced by the validator when available.
    if (result.url) {
      container[field] = result.url;
    }
    next();
  };
};

module.exports = validate;
module.exports.validateQuery = validateQuery;
module.exports.validateUrlField = validateUrlField;
