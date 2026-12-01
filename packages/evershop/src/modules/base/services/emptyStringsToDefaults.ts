// Loose on purpose: the schemas are typed from their JSON, and their property
// definitions have nothing in common with `{ default?: unknown }`.
type SchemaWithProperties = { properties?: Record<string, unknown> };

const hasOwn = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

/**
 * Turns a field that is SENT as an empty string into its schema `default`.
 *
 * An HTML form has no way to send "no value": an empty field arrives as "".
 * The admin forms rely on that for "none": a top-level category sends
 * `parent_id: ""`, a product whose category was unassigned sends
 * `category_id: ""`, a coupon without dates sends `start_date: ""`.
 *
 * The update services used to validate with Ajv's `useDefaults: 'empty'`,
 * which replaced such a value with the field's `default` (null for these).
 * Since 2.4.0 they validate with `useDefaults: false`, so that a field the
 * caller OMITS is not reset to its default (#1103). That also stopped the
 * replacement, and the "" reached the schema pattern ("Parent ID must be a
 * valid numeric ID") or the database (`''` for a timestamp column).
 *
 * This puts the replacement back for the fields that are sent, and only for
 * them: a top-level property of `data` whose value is exactly "" and whose
 * schema declares a `default` gets a copy of that default. An omitted field
 * stays omitted, and null stays null. Call it with the schema the validator
 * compiles (after the registry processors, so fields an extension adds are
 * covered), before validating. Like Ajv, it changes `data` in place.
 */
export function emptyStringsToDefaults<T>(
  schema: SchemaWithProperties,
  data: T
): T {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return data;
  }
  const record = data as Record<string, unknown>;
  for (const [field, definition] of Object.entries(schema.properties ?? {})) {
    if (
      record[field] === '' &&
      hasOwn(record, field) &&
      typeof definition === 'object' &&
      definition !== null &&
      hasOwn(definition, 'default')
    ) {
      record[field] = structuredClone(
        (definition as { default: unknown }).default
      );
    }
  }
  return data;
}
