export function formatPhoneNumber(number) {
  if (!number) return '—'
  const cleaned = number.replace(/\D/g, '')
  if (cleaned.length === 10) {
    return `+91 ${cleaned.slice(0, 5)} ${cleaned.slice(5)}`
  }
  if (cleaned.length === 11 && cleaned.startsWith('0')) {
    return `+91 ${cleaned.slice(1, 6)} ${cleaned.slice(6)}`
  }
  if (cleaned.length === 12 && cleaned.startsWith('91')) {
    return `+91 ${cleaned.slice(2, 7)} ${cleaned.slice(7)}`
  }
  return number
}

export function normalizePhoneInput(input) {
  return input
    .split(/[\n,;]+/)
    .map((n) => n.trim())
    .filter((n) => n.length > 0)
    .join('\n')
}

export function countValidNumbers(input) {
  if (!input || typeof input !== 'string') return 0
  const numbers = input
    .split(/[\n,;]+/)
    .map((n) => n.trim())
    .filter((n) => n.length > 0)
  return numbers.length
}