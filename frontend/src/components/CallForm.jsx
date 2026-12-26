import { useState } from 'react'
import { Alert, InlineAlert } from './DNCAlert'

/**
 * Validates and normalizes an Indian phone number.
 * Mirrors the backend normalization logic in backend/services/phoneNormalizer.js.
 * Additionally rejects:
 * - Alphabetic characters (backend silently strips them)
 * - Misplaced or repeated '+' characters
 * Returns { isValid: boolean, normalized: string | null, error: string | null }
 * normalized is the 10-digit number (canonical format for API)
 */
function validateAndNormalizePhone(phone) {
  if (!phone || typeof phone !== 'string') {
    return { isValid: false, normalized: null, error: 'Phone number is required' }
  }

  const original = String(phone).trim()

  // Reject alphabetic characters anywhere (backend silently strips them)
  if (/[a-zA-Z]/.test(original)) {
    return {
      isValid: false,
      normalized: null,
      error: 'Phone number must not contain letters'
    }
  }

  // Reject misplaced or repeated '+' characters
  // Valid: no '+', or single '+' at start only
  const plusCount = (original.match(/\+/g) || []).length
  if (plusCount > 1) {
    return {
      isValid: false,
      normalized: null,
      error: 'Phone number must not contain multiple "+" characters'
    }
  }
  if (plusCount === 1 && !original.startsWith('+')) {
    return {
      isValid: false,
      normalized: null,
      error: 'Phone number must not contain "+" except at the start'
    }
  }

  // Now normalize exactly like backend (backend/services/phoneNormalizer.js)
  // Strip all non-digit characters except +
  let normalized = original.replace(/[^\d+]/g, '')

  // Remove leading + if present
  if (normalized.startsWith('+')) {
    normalized = normalized.slice(1)
  }

  // Remove leading 91 (country code) if present and length is 12
  if (normalized.startsWith('91') && normalized.length === 12) {
    normalized = normalized.slice(2)
  }

  // Remove leading 0 if present and length is 11
  if (normalized.startsWith('0') && normalized.length === 11) {
    normalized = normalized.slice(1)
  }

  // Validate: must be exactly 10 digits
  if (!/^\d{10}$/.test(normalized)) {
    return {
      isValid: false,
      normalized: null,
      error: 'Enter a valid 10-digit Indian mobile number (e.g., 9876543210, +91 98765 43210, 919876543210, 09876543210)'
    }
  }

  return { isValid: true, normalized, error: null }
}

export function CallForm({ onSubmit, loading, initialData = {} }) {
  const [phoneNumber, setPhoneNumber] = useState(initialData.phoneNumber || '')
  const [customerName, setCustomerName] = useState(initialData.customerName || '')
  const [dncError, setDncError] = useState(null)
  const [generalError, setGeneralError] = useState(null)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setDncError(null)
    setGeneralError(null)

    const validation = validateAndNormalizePhone(phoneNumber)
    if (!validation.isValid) {
      setGeneralError(validation.error)
      return
    }

    try {
      // Send the normalized number to the API (format expected by backend)
      await onSubmit({ phoneNumber: validation.normalized, customerName: customerName.trim() || undefined })
    } catch (error) {
      if (error.code === 'DO_NOT_CALL') {
        setDncError(error.message)
      } else {
        setGeneralError(error.message || 'Failed to initiate call')
      }
    }
  }

  const validation = validateAndNormalizePhone(phoneNumber)
  const isButtonDisabled = loading || !validation.isValid

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {dncError && <Alert type="danger" title="Call Blocked" message={dncError} code="DO_NOT_CALL" onDismiss={() => setDncError(null)} />}
      {generalError && <Alert type="danger" message={generalError} code="ERROR" onDismiss={() => setGeneralError(null)} />}

      <div>
        <label htmlFor="phoneNumber" className="label label-required">
          Phone Number
        </label>
        <input
          id="phoneNumber"
          type="tel"
          value={phoneNumber}
          onChange={(e) => setPhoneNumber(e.target.value)}
          placeholder="e.g., 9876543210, +91 98765 43210, or 919876543210"
          className={`input ${!validation.isValid && phoneNumber ? 'input-error' : validation.isValid && phoneNumber ? 'input-success' : ''}`}
          disabled={loading}
          required
          autoComplete="tel"
          aria-describedby={!validation.isValid && phoneNumber ? 'phone-error' : validation.isValid && phoneNumber ? 'phone-success' : 'phone-hint'}
          aria-invalid={!validation.isValid && phoneNumber}
        />
        <p id="phone-hint" className="form-hint">Enter a valid 10-digit Indian mobile number (e.g., 9876543210, +91 98765 43210, 919876543210)</p>
        {!validation.isValid && phoneNumber && (
          <p id="phone-error" className="form-error" role="alert">{validation.error}</p>
        )}
        {validation.isValid && phoneNumber && (
          <p id="phone-success" className="form-hint text-success-600">Valid phone number</p>
        )}
      </div>

      <div>
        <label htmlFor="customerName" className="label">
          Customer Name (Optional)
        </label>
        <input
          id="customerName"
          type="text"
          value={customerName}
          onChange={(e) => setCustomerName(e.target.value)}
          placeholder="e.g., Rajesh Kumar"
          className="input"
          disabled={loading}
          autoComplete="name"
        />
      </div>

      <div className="space-y-3 pt-2">
        <button
          type="submit"
          disabled={isButtonDisabled}
          className="btn btn-primary btn-lg w-full"
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Initiating...
            </span>
          ) : (
            'Call Now'
          )}
        </button>

        {!loading && !validation.isValid && phoneNumber && (
          <InlineAlert type="danger" message={validation.error} />
        )}
        {!loading && !phoneNumber.trim() && (
          <InlineAlert type="info" message="Enter a phone number to enable Call Now" />
        )}
      </div>
    </form>
  )
}