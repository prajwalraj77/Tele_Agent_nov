import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { callsApi } from '../api/calls'
import { CallForm } from '../components/CallForm'
import { Alert } from '../components/DNCAlert'
import { formatPhoneNumber } from '../utils/phone'

export function InitiateCall() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(null)
  const [error, setError] = useState(null)

  const handleSubmit = async (data) => {
    setLoading(true)
    setSuccess(null)
    setError(null)
    try {
      const result = await callsApi.initiateCall(data.phoneNumber)
      setSuccess(result)
      setTimeout(() => navigate('/history'), 3000)
    } catch (error) {
      setError(error.message || 'Failed to initiate call')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <div className="page-header">
        <h1 className="page-title">New Outbound Call</h1>
        <p className="page-subtitle">Initiate a call to a customer</p>
      </div>

      {error && (
        <Alert
          type="danger"
          title="Call Failed"
          message={error}
          onDismiss={() => setError(null)}
        />
      )}

      {success && (
        <div className="card card-elevated p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-success-100 text-success-600 flex items-center justify-center flex-shrink-0">
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            </div>
            <div>
              <p className="font-medium text-primary-900">Call Initiated Successfully</p>
              <p className="text-sm text-primary-500">Redirecting to call history in 3 seconds...</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Call ID</p>
              <p className="font-mono text-sm text-primary-900 mt-0.5">{success.callId}</p>
            </div>
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Exotel SID</p>
              <p className="font-mono text-sm text-primary-900 mt-0.5">{success.callSid}</p>
            </div>
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Customer</p>
              <p className="text-sm text-primary-900 mt-0.5">{success.customer?.name || 'New customer'}</p>
            </div>
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Phone</p>
              <p className="font-mono text-sm text-primary-900 mt-0.5">{success.customer?.phoneNumber ? formatPhoneNumber(success.customer.phoneNumber) : '—'}</p>
            </div>
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Customer ID</p>
              <p className="font-mono text-sm text-primary-900 mt-0.5">{success.customer?.customerId || '—'}</p>
            </div>
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Customer Exists</p>
              <p className="text-sm text-primary-900 mt-0.5">{success.customerExists ? 'Yes' : 'No'}</p>
            </div>
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Interest Status</p>
              <p className="text-sm text-primary-900 mt-0.5">{success.customer?.interestStatus || '—'}</p>
            </div>
            <div className="bg-primary-50 rounded-lg p-3">
              <p className="text-xs font-medium text-primary-500">Do Not Call</p>
              <p className="text-sm text-primary-900 mt-0.5">{success.customer?.doNotCall ? 'Yes' : 'No'}</p>
            </div>
            {success.customer?.latestSummary && (
              <div className="sm:col-span-2 bg-primary-50 rounded-lg p-3">
                <p className="text-xs font-medium text-primary-500">Latest Summary</p>
                <p className="text-sm text-primary-800 mt-0.5 whitespace-pre-wrap">{success.customer.latestSummary}</p>
              </div>
            )}
          </div>

          {success.message && (
            <p className="text-sm text-success-700 mb-3">{success.message}</p>
          )}

          <div className="flex items-center gap-2 text-sm text-primary-500">
            <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            Redirecting to call history...
          </div>
        </div>
      )}

      <section className="card card-elevated p-5" aria-labelledby="call-form-heading">
        <h2 id="call-form-heading" className="heading-sm text-primary-900 mb-5">Call Details</h2>
        <CallForm onSubmit={handleSubmit} loading={loading} />
      </section>
    </div>
  )
}