import { describe, it, expect } from '@jest/globals';
import { categoryDataSchema } from '../../../catalog/services/category/categoryDataSchema.js';
import { emptyStringsToDefaults } from '../../services/emptyStringsToDefaults.js';
import { getAjv } from '../../services/getAjv.js';

/**
 * The admin forms send "" for "no value" (a top-level category's parent_id, an
 * unassigned product category, a coupon without dates). The update services
 * validate without schema defaults (#1103), so the "" has to become the
 * field's default before validation, as Ajv's `useDefaults: 'empty'` did.
 */
const schema = {
  properties: {
    parent_id: { type: ['string', 'number', 'null'], default: null },
    description: { type: 'array', default: [] as unknown[] },
    name: { type: 'string' }
  }
};

describe('emptyStringsToDefaults', () => {
  it('gives a field sent as "" its default', () => {
    const data = { parent_id: '', description: '' };
    emptyStringsToDefaults(schema, data);
    expect(data).toEqual({ parent_id: null, description: [] });
  });

  it('leaves an omitted field omitted (the #1103 fix stays)', () => {
    const data: Record<string, unknown> = { name: 'Bags' };
    emptyStringsToDefaults(schema, data);
    expect(data).toEqual({ name: 'Bags' });
    expect('parent_id' in data).toBe(false);
  });

  it('leaves every other value alone, null included', () => {
    for (const value of [null, 0, false, ' ', '5', 5]) {
      const data = { parent_id: value };
      emptyStringsToDefaults(schema, data);
      expect(data).toEqual({ parent_id: value });
    }
  });

  it('leaves "" alone for a field without a default', () => {
    const data = { name: '' };
    emptyStringsToDefaults(schema, data);
    expect(data).toEqual({ name: '' });
  });

  it('gives each payload its own copy of the default', () => {
    const first = emptyStringsToDefaults(schema, { description: '' });
    (first.description as unknown as unknown[]).push('x');
    expect(schema.properties.description.default).toEqual([]);
    expect(emptyStringsToDefaults(schema, { description: '' })).toEqual({
      description: []
    });
  });

  it('ignores a payload that is not an object', () => {
    expect(emptyStringsToDefaults(schema, null)).toBe(null);
    expect(emptyStringsToDefaults(schema, 'x')).toBe('x');
    expect(emptyStringsToDefaults(schema, [''])).toEqual(['']);
  });

  it('lets the category update validator accept a top-level category from the form', () => {
    const validate = getAjv({ useDefaults: false }).compile({
      ...categoryDataSchema,
      required: []
    });
    const sent = { parent_id: '' };
    // Without the helper: the 2.4.0 error.
    expect(validate({ ...sent })).toBe(false);
    expect(validate.errors?.[0].message).toBe(
      'Parent ID must be a valid numeric ID'
    );
    // With it: valid, and no parent.
    const data = emptyStringsToDefaults(categoryDataSchema, { ...sent });
    expect(validate(data)).toBe(true);
    expect(data).toEqual({ parent_id: null });
  });
});
