// Delivery addresses: form checks and display helpers. No server-only code here.
import { SHIPPING_COUNTRIES } from '../config/shipping';
import { text } from './contact';

export const MAX_ADDRESSES = 10;
export const ADDRESS_LIMITS = {
  fullName: 100,
  line1: 120,
  line2: 120,
  city: 80,
  postalCode: 20,
  region: 80,
  phone: 30,
} as const;

export interface AddressValues {
  fullName: string;
  line1: string;
  line2: string;
  city: string;
  postalCode: string;
  region: string;
  country: string;
  phone: string;
  isDefault: boolean;
}
export type AddressErrors = Partial<Record<keyof AddressValues, string>>;

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (code: string) => countryNames.of(code) ?? code;

/** The country choices, sorted by their English name. */
export const countryOptions = () =>
  SHIPPING_COUNTRIES.map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name, 'en'));

export const isShippingCountry = (code: string) => (SHIPPING_COUNTRIES as readonly string[]).includes(code);

export const emptyAddressValues = (): AddressValues => ({
  fullName: '',
  line1: '',
  line2: '',
  city: '',
  postalCode: '',
  region: '',
  // Only one country to deliver to: already chosen.
  country: SHIPPING_COUNTRIES.length === 1 ? SHIPPING_COUNTRIES[0] : '',
  phone: '',
  isDefault: false,
});

/** Postcode formats checked (and tidied) for some countries; others only need to be filled in. */
const POSTCODES: Record<string, { re: RegExp; tidy: (m: RegExpMatchArray) => string; example: string }> = {
  NL: { re: /^(\d{4})\s*([A-Z]{2})$/, tidy: (m) => `${m[1]} ${m[2]}`, example: '1234 AB' },
};

/** Reads and checks the address form. Errors are keyed by field. */
export function checkAddressForm(form: FormData) {
  const one = (name: string, max: number) => text(form.get(name), max).replace(/\s+/g, ' ');
  const values: AddressValues = {
    fullName: one('full_name', ADDRESS_LIMITS.fullName),
    line1: one('line1', ADDRESS_LIMITS.line1),
    line2: one('line2', ADDRESS_LIMITS.line2),
    city: one('city', ADDRESS_LIMITS.city),
    postalCode: one('postal_code', ADDRESS_LIMITS.postalCode).toUpperCase(),
    region: one('region', ADDRESS_LIMITS.region),
    country: one('country', 2).toUpperCase(),
    phone: one('phone', ADDRESS_LIMITS.phone),
    isDefault: form.get('is_default') === 'on',
  };
  const errors: AddressErrors = {};
  if (!values.fullName) errors.fullName = 'Please enter the name of the person receiving the parcel.';
  if (!values.line1) errors.line1 = 'Please enter the street and number.';
  if (!values.city) errors.city = 'Please enter the town or city.';
  const postcodeRule = POSTCODES[values.country];
  const postcodeMatch = postcodeRule && values.postalCode.match(postcodeRule.re);
  if (!values.postalCode) errors.postalCode = 'Please enter the postcode.';
  else if (postcodeRule && !postcodeMatch) errors.postalCode = `Please enter the postcode like ${postcodeRule.example}.`;
  else if (postcodeMatch) values.postalCode = postcodeRule.tidy(postcodeMatch);
  if (!isShippingCountry(values.country)) errors.country = 'Please choose a country.';
  if (values.phone && !/^\+?[\d\s().-]{6,}$/.test(values.phone))
    errors.phone = 'Please enter a phone number using digits (a leading + is fine).';
  return { values, errors };
}

/** The address as display lines (without the name). */
export function addressLines(a: Pick<AddressValues, 'line1' | 'line2' | 'city' | 'postalCode' | 'region' | 'country'>) {
  return [a.line1, a.line2, [a.postalCode, a.city].join(' '), a.region, countryName(a.country)].filter(Boolean);
}
