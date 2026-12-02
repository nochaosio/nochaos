// Data-control (LGPD) helpers shared by the privacy page.

export const DETECTORS = {
  email: ['E-mail addresses', 'ana.silva@empresa.com.br'],
  cpf: ['CPF', '529.982.247-25 (validated by check digits)'],
  cnpj: ['CNPJ', '11.222.333/0001-81 (validated by check digits)'],
  credit_card: ['Payment card numbers', '4111 1111 1111 1111 (validated by Luhn)'],
  phone: ['Phone numbers', '(11) 98765-4321, +5511987654321'],
  bearer_token: ['Bearer tokens', 'Authorization: Bearer eyJhbGci…'],
  ipv4: ['IPv4 addresses', '203.0.113.7'],
  custom: ['Custom pattern', 'your own regular expression (RE2 syntax)'],
};

export const SUGGESTED_DROPS = [
  'http.request.header.authorization',
  'http.request.header.cookie',
  'http.response.header.set-cookie',
  'enduser.id',
  'user.email',
  'client.address',
];

export const RULE_NAME = /^[a-z][a-z0-9_]{1,39}$/;
export const ATTR_KEY = /^[A-Za-z0-9_.\-/]{1,200}$/;
const PROTECTED = new Set(['tenant.id', 'deployment.environment.name', 'service.name']);

/** Returns an error message for a new custom rule, or null. */
export function checkCustom(rules, name, pattern) {
  if (!RULE_NAME.test(name)) return 'Name: 2-40 lowercase letters, digits or _, starting with a letter.';
  if (rules.some((r) => r.name === name)) return 'A rule with this name already exists.';
  if (!pattern || pattern.length > 300) return 'The pattern must have 1 to 300 characters.';
  try {
    if (new RegExp(pattern).test('')) return 'The pattern must not match empty text.';
  } catch {
    return 'Invalid regular expression.';
  }
  return null;
}

/** Returns an error message for an attribute key to drop, or null. */
export function checkDropKey(keys, key) {
  if (!ATTR_KEY.test(key)) return 'Use letters, digits and . _ - / only.';
  if (PROTECTED.has(key)) return `${key} is required by the platform.`;
  if (keys.includes(key)) return 'Already in the list.';
  return null;
}

export const activeCount = (policy) => (policy?.rules || []).filter((r) => r.enabled).length + (policy?.drop_keys || []).length;
