/**
 * E.164 phone number normalization and validation (default country: +91 India).
 * Accepts inputs like:
 *   "9876543210"        -> "+919876543210"
 *   "09876543210"       -> "+919876543210"
 *   "919876543210"      -> "+919876543210"
 *   "+91 98765-43210"   -> "+919876543210"
 *   "+1 (415) 555-2671" -> "+14155552671"
 */
const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export function isValidE164Phone(value: string): boolean {
  return E164_REGEX.test(value);
}

export function normalizeE164Phone(
  raw: string | null | undefined,
  defaultCountryCode = '+91'
): { valid: boolean; normalized: string | null; error?: string } {
  if (raw == null) {
    return { valid: true, normalized: null };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { valid: true, normalized: null };
  }

  // Strip spaces, dashes, parentheses, dots
  const stripped = trimmed.replace(/[\s\-().]/g, '');

  let candidate: string;
  if (stripped.startsWith('+')) {
    candidate = stripped;
  } else if (stripped.startsWith('00')) {
    candidate = `+${stripped.slice(2)}`;
  } else if (/^\d{10}$/.test(stripped)) {
    candidate = `${defaultCountryCode}${stripped}`;
  } else if (/^0\d{10}$/.test(stripped)) {
    candidate = `${defaultCountryCode}${stripped.slice(1)}`;
  } else if (/^91\d{10}$/.test(stripped) && defaultCountryCode === '+91') {
    candidate = `+${stripped}`;
  } else if (/^\d{11,15}$/.test(stripped)) {
    candidate = `+${stripped}`;
  } else {
    return {
      valid: false,
      normalized: null,
      error: `Invalid phone number "${trimmed}". Expected 10-digit mobile or E.164 format (e.g. +919876543210)`
    };
  }

  if (!isValidE164Phone(candidate)) {
    return {
      valid: false,
      normalized: null,
      error: `Invalid E.164 phone number "${trimmed}" (normalized: "${candidate}")`
    };
  }

  return { valid: true, normalized: candidate };
}
