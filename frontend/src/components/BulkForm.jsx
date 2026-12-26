import { useState } from 'react'
import { countValidNumbers, normalizePhoneInput } from '../utils/phone'
import { Alert, InlineAlert } from './DNCAlert'

export function BulkForm({ onSubmit, loading, initialData = {} }) {
  const [name, setName] = useState(initialData.name || '')
  const [phoneNumbers, setPhoneNumbers] = useState(initialData.phoneNumbers || '')
  const [error, setError] = useState(null)
  const [validation, setValidation] = useState({ count: 0, valid: false })

  const handlePhoneChange = (e) => {
    const value = e.target.value
    setPhoneNumbers(value)
    const count = countValidNumbers(value)
    setValidation({ count, valid: count > 0 })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(null)

    if (!validation.valid) {
      setError('At least one valid phone number is required')
      return
    }

    const normalized = normalizePhoneInput(phoneNumbers)
    try {
      await onSubmit({ name: name.trim() || undefined, phoneNumbers: normalized })
    } catch (error) {
      setError(error.message || 'Failed to create campaign')
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {error && <Alert type="danger" message={error} code="ERROR" onDismiss={() => setError(null)} />}

      <div>
        <label htmlFor="campaignName" className="label">
          Campaign Name (Optional)
        </label>
        <input
          id="campaignName"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Q1 Outreach Campaign"
          className="input"
          disabled={loading}
          autoComplete="off"
        />
      </div>

      <div>
        <label htmlFor="phoneNumbers" className="label label-required flex items-center gap-2">
          Phone Numbers
          <span className="text-sm font-normal text-primary-500">
            {validation.count} number{validation.count !== 1 ? 's' : ''} entered
          </span>
        </label>
        <textarea
          id="phoneNumbers"
          value={phoneNumbers}
          onChange={handlePhoneChange}
          placeholder={`Enter one number per line, or separate by commas/semicolons
Example:
9876543210
9876543211
+91 98765 43212`}
          rows={6}
          className={`input font-mono text-sm resize-y ${validation.valid ? 'input-success' : ''}`}
          disabled={loading}
          required
          aria-describedby="phoneNumbers-hint"
        />
        <p id="phoneNumbers-hint" className="form-hint">One number per line. Comma, semicolon, or newline separated.</p>
        {!validation.valid && phoneNumbers && (
          <InlineAlert type="danger" message="Enter at least one valid phone number" />
        )}
      </div>

      <button
        type="submit"
        disabled={loading || !validation.valid}
        className="btn btn-primary btn-lg w-full"
      >
        {loading ? (
          <span className="flex items-center justify-center gap-2">
            <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            Creating...
          </span>
        ) : (
          'Create Campaign'
        )}
      </button>
    </form>
  )
}