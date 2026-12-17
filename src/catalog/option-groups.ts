import type { OptionGroup } from '../generated/prisma/client';

/** URL keys used by the frontend ("brands", "bodyTypes", ...) mapped to the database enum. */
export const OPTION_GROUP_KEYS = {
  brands: 'BRAND',
  categories: 'CATEGORY',
  bodyTypes: 'BODY_TYPE',
  fuelTypes: 'FUEL_TYPE',
  transmissions: 'TRANSMISSION',
  conditions: 'CONDITION',
  colors: 'COLOR',
  features: 'FEATURE',
  warranties: 'WARRANTY',
  availability: 'AVAILABILITY',
} as const satisfies Record<string, OptionGroup>;

export type OptionGroupKey = keyof typeof OPTION_GROUP_KEYS;
export const OPTION_GROUP_KEY_LIST = Object.keys(OPTION_GROUP_KEYS) as OptionGroupKey[];

export const groupKeyOf = (group: OptionGroup): OptionGroupKey =>
  OPTION_GROUP_KEY_LIST.find((key) => OPTION_GROUP_KEYS[key] === group)!;

/** Which Product column points at an option of each single-value group. */
export const PRODUCT_FK_BY_GROUP = {
  BRAND: 'brandId',
  CATEGORY: 'categoryId',
  BODY_TYPE: 'bodyTypeId',
  FUEL_TYPE: 'fuelTypeId',
  TRANSMISSION: 'transmissionId',
  CONDITION: 'conditionId',
  WARRANTY: 'warrantyId',
  AVAILABILITY: 'availabilityId',
} as const;
