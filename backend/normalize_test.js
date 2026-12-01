const { normalizePhoneNumber } = require('./services/phoneNormalizer');

const numbers = ['8197983277', '9187715069'];

for (const num of numbers) {
  const normalized = normalizePhoneNumber(num);
  const canonical = /^\+91\d{10}$/.test(normalized || '');
  const idempotent = normalizePhoneNumber(normalized) === normalized;
  console.log(`Input: ${num}`);
  console.log(`  Normalized: ${normalized}`);
  console.log(`  Canonical format (^+91\d{10}$): ${canonical}`);
  console.log(`  Idempotent: ${idempotent}`);
  console.log('');
}
