import type { ValidationError } from 'class-validator';

/** Field names whose plain-English form isn't just the split camelCase. */
const LABELS: Record<string, string> = {
  priceUsd: 'USD price',
  priceBdt: 'BDT price',
  compareAtPriceUsd: 'USD compare-at price',
  compareAtPriceBdt: 'BDT compare-at price',
  minPrice: 'Minimum price',
  maxPrice: 'Maximum price',
  sku: 'SKU',
  url: 'URL',
  href: 'Link',
  imageUrl: 'Image',
  imageAlt: 'Image description',
  avatarUrl: 'Profile picture',
  logoUrl: 'Logo',
  backgroundImage: 'Background image',
  publicId: 'Image',
  phoneNumber: 'Phone number',
  phone: 'Phone number',
  email: 'Email',
  query: 'Order number or phone number',
  isDefault: 'Default address',
  isFeatured: 'Featured',
  marketingOptIn: 'Newsletter preference',
  preferredCurrency: 'Currency',
  engineSize: 'Engine size',
  line1: 'Address line 1',
  line2: 'Address line 2',
  regionCode: 'Region',
  cityCode: 'City',
  cityName: 'City',
  areaCode: 'Area',
  colorId: 'Colour',
  colorName: 'Colour name',
  deliveryFeeUsd: 'USD delivery fee',
  deliveryFeeBdt: 'BDT delivery fee',
  freeDeliveryOverUsd: 'USD free-delivery amount',
  freeDeliveryOverBdt: 'BDT free-delivery amount',
  codEnabled: 'Cash on delivery',
  paymentMethod: 'Payment method',
  couponCode: 'Coupon code',
  percentOff: 'Percentage off',
  amountOffUsd: 'USD amount off',
  amountOffBdt: 'BDT amount off',
  maxDiscountUsd: 'USD maximum discount',
  maxDiscountBdt: 'BDT maximum discount',
  minOrderUsd: 'USD minimum order',
  minOrderBdt: 'BDT minimum order',
  usageLimit: 'Total uses',
  perUserLimit: 'Uses per customer',
  id: 'ID',
  ids: 'IDs',
};

/** "brandId" → "Brand", "featureIds" → "Features", "firstName" → "First name". */
export function fieldLabel(property: string): string {
  if (LABELS[property]) return LABELS[property];
  const base = property.replace(/Ids$/, 's').replace(/(?<=.)Id$/, '');
  const words = base.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const UNKNOWN_FIELD = ' is not an accepted field';

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

const plural = (n: string, word: string) => `${n} ${word}${n === '1' ? '' : 's'}`;

/** Most important first: a missing or wrongly typed value is reported before its length or range. */
const PRIORITY = [
  'whitelistValidation',
  'isDefined',
  'isNotEmpty',
  'isString',
  'isInt',
  'isNumber',
  'isBoolean',
  'isArray',
  'isEmail',
  'isUuid',
  'isDateString',
  'isIn',
  'isEnum',
];

/**
 * One readable sentence for a field's failed rule. Messages written in the DTO are kept as they
 * are; class-validator's defaults ("firstName must be longer than or equal to 2 characters") are
 * reworded for people ("First name must be at least 2 characters").
 */
function describe(error: ValidationError, label: string): string {
  const constraints = error.constraints ?? {};
  const keys = Object.keys(constraints).sort((a, b) => {
    const rank = (key: string) => (PRIORITY.includes(key) ? PRIORITY.indexOf(key) : PRIORITY.length);
    return rank(a) - rank(b);
  });
  const key = keys[0];
  const message = constraints[key];

  if (key === 'whitelistValidation') return `"${error.property}"${UNKNOWN_FIELD}`;

  const each = /^each value in /.test(message);
  const isDefault = each || message.startsWith(`${error.property} `);
  if (!isDefault) return message; // written for people in the DTO

  if (!each && isBlank(error.value)) return `${label} is required`;

  const subject = each ? `Every entry in ${label.toLowerCase()}` : label;
  const n = message.slice(message.indexOf(error.property) + error.property.length).match(/-?\d+(\.\d+)?/)?.[0] ?? '';

  switch (key) {
    case 'isDefined':
    case 'isNotEmpty':
      return `${subject} is required`;
    case 'isString':
      return `${subject} must be text`;
    case 'isEmail':
      return 'Enter a valid email address';
    case 'minLength':
      return `${subject} must be at least ${plural(n, 'character')}`;
    case 'maxLength':
      return `${subject} must be ${plural(n, 'character')} or fewer`;
    case 'min':
      return `${subject} must be at least ${n}`;
    case 'max':
      return `${subject} must be ${n} or less`;
    case 'isInt':
      return `${subject} must be a whole number`;
    case 'isNumber':
      return `${subject} must be a valid number`;
    case 'isPositive':
      return `${subject} must be greater than 0`;
    case 'isBoolean':
      return `${subject} must be true or false`;
    case 'isArray':
      return `${subject} must be a list`;
    case 'arrayMinSize':
      return `${subject} must have at least ${plural(n, 'item')}`;
    case 'arrayMaxSize':
      return `${subject} can have at most ${plural(n, 'item')}`;
    case 'arrayUnique':
      return `${subject} can't contain duplicates`;
    case 'isIn':
    case 'isEnum': {
      const options = message.split(': ')[1]?.split(', ') ?? [];
      return options.length && options.length <= 6
        ? `${subject} must be one of: ${options.join(', ')}`
        : `${subject} is not a valid choice`;
    }
    case 'isDateString':
    case 'isISO8601':
      return `${subject} must be a valid date`;
    case 'isUrl':
      return `${subject} must be a valid link`;
    case 'matches':
      return `${subject} is not valid`;
    default:
      return `${subject} is not valid`;
  }
}

const singular = (label: string) => label.replace(/s$/, '');

/** Walks nested DTOs: an error in variants[1].sku reads "Variant 2: SKU is required". */
function collect(errors: ValidationError[], prefix: string, parent: string, out: string[]): void {
  for (const error of errors) {
    const isIndex = /^\d+$/.test(error.property);
    const itemName = `${singular(fieldLabel(parent)) || 'Item'} ${Number(error.property) + 1}`;
    if (error.constraints && Object.keys(error.constraints).length) {
      out.push(prefix + describe(error, isIndex ? itemName : fieldLabel(error.property)));
    }
    if (error.children?.length) {
      collect(error.children, isIndex ? `${prefix}${itemName}: ` : prefix, error.property, out);
    }
  }
}

/** Readable messages, one per field, in the order the fields failed. */
export function formatValidationErrors(errors: ValidationError[]): string[] {
  const messages: string[] = [];
  collect(errors, '', '', messages);
  // Unknown fields come last: the first message is the one a person sees, and it should be about
  // something they can fix in the form.
  const unknown = (message: string) => Number(message.endsWith(UNKNOWN_FIELD));
  messages.sort((a, b) => unknown(a) - unknown(b));
  return messages.length ? messages : ['Please check the details and try again'];
}
