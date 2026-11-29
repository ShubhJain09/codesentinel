// Shared, deliberately small JSON Schema vocabulary. Every object is closed.
type Scalar = string | number | boolean | null
export type Schema =
  | { readonly type: 'string'; readonly minLength?: number; readonly maxLength?: number; readonly pattern?: string }
  | { readonly type: 'integer'; readonly minimum?: number; readonly maximum?: number }
  | { readonly type: 'boolean' }
  | { readonly const: Scalar }
  | { readonly enum: readonly string[] }
  | { readonly type: 'array'; readonly items: Schema; readonly minItems?: number; readonly maxItems?: number }
  | { readonly type: 'object'; readonly properties: Readonly<Record<string, Schema>>;
      readonly required: readonly string[]; readonly additionalProperties: false }
  | { readonly anyOf: readonly Schema[] }
  | { readonly $ref: `#/$defs/${string}` }

type Fields = Readonly<Record<string, Schema>>

export const string = (constraints: { minLength?: number; maxLength?: number; pattern?: string } = {}) =>
  ({ type: 'string', ...constraints } as const)
export const integer = (minimum = 0, maximum = Number.MAX_SAFE_INTEGER) =>
  ({ type: 'integer', minimum, maximum } as const)
export const boolean = { type: 'boolean' } as const
export const literal = <const T extends Scalar>(value: T) => ({ const: value } as const)
export const enumeration = <const T extends readonly string[]>(...values: T) => ({ enum: values } as const)
export const array = <const T extends Schema>(items: T, maxItems: number, minItems = 0) =>
  ({ type: 'array', items, minItems, maxItems } as const)
export const ref = <const T extends string>(name: T) => ({ $ref: `#/$defs/${name}` as const })
export const union = <const T extends readonly Schema[]>(...variants: T) => ({ anyOf: variants } as const)

export function object<const R extends Fields, const O extends Fields = Record<never, never>>(
  required: R,
  optional?: O,
) {
  return {
    type: 'object',
    properties: { ...optional, ...required } as R & O,
    required: Object.keys(required) as (keyof R & string)[],
    additionalProperties: false,
  } as const
}
