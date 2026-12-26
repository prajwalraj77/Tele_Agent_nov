import { useEffect, useState } from 'react'
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom'
import { customersApi } from '../api/customers'
import { formatPhoneNumber } from '../utils/phone'
import { StatusBadge } from '../components/StatusBadge'
import { Alert } from '../components/DNCAlert'

export function CustomerDetails() {
  const { customerId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const viewAll = searchParams.get('view') === 'all'

  useEffect(() => {
    if (!customerId) return
    let cancelled = false

    async function loadCustomer() {
      try {
        setLoading(true)
        setError(null)
        const result = await customersApi.getCustomerDetails(customerId)
        if (cancelled) return
        setData(result)
      } catch (err) {
        if (cancelled) return
        setError(err.message || 'Failed to load customer details')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadCustomer()
    return () => { cancelled = true }
  }, [customerId])

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto py-8 space-y-6">
        <div className="page-header">
          <h1 className="page-title">Customer Details</h1>
        </div>
        <div className="card card-elevated p-5 skeleton-card" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="max-w-6xl mx-auto py-8 space-y-6">
        <div className="page-header">
          <h1 className="page-title">Customer Details</h1>
        </div>
        <Alert
          type="danger"
          title="Failed to load customer"
          message={error}
          onDismiss={() => navigate('/customers')}
        />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="max-w-6xl mx-auto py-8 space-y-6">
        <div className="page-header">
          <h1 className="page-title">Customer Details</h1>
        </div>
        <div className="card card-elevated p-8 text-center">
          <p className="text-primary-500">Customer not found</p>
          <Link to="/customers" className="btn btn-primary mt-4">Back to customers</Link>
        </div>
      </div>
    )
  }

  const { customer, followUp, latestCall, callHistory } = data
  const allCalls = callHistory || []
  const displayCalls = viewAll ? allCalls : allCalls.slice(0, 20)

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Link to="/customers" className="btn btn-ghost btn-sm mb-3">&larr; Back to customers</Link>
          <h1 className="page-title">{customer.name || 'Unknown Customer'}</h1>
          <p className="page-subtitle font-mono">{formatPhoneNumber(customer.phoneNumber)}</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => window.location.reload()}
            className="btn btn-outline btn-sm"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Customer Profile */}
      <section className="card card-elevated p-5">
        <div className="flex items-start justify-between mb-5">
          <h2 className="heading-lg text-primary-900">Customer Profile</h2>
          <div className="flex items-center gap-3">
            <span className={`badge ${customer.doNotCall ? 'badge-danger' : 'badge-success'}`}>
              {customer.doNotCall ? 'Do Not Call' : 'Call Allowed'}
            </span>
            <span className={`badge ${getInterestBadge(customer.interestStatus)}`}>
              {customer.interestStatus || 'Unknown'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Interest Score</p>
            <p className={`text-3xl font-bold mt-1 ${customer.interestScore > 50 ? 'text-success-700' : customer.interestScore === 0 ? 'text-danger-700' : 'text-primary-900'}`}>
              {customer.interestScore !== null && customer.interestScore !== undefined ? customer.interestScore : '—'}
            </p>
          </div>
          <div className="bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Total Calls</p>
            <p className="text-3xl font-bold text-primary-900 mt-1">{customer.totalCalls || 0}</p>
          </div>
          <div className="bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Incoming</p>
            <p className="text-3xl font-bold text-primary-900 mt-1">{customer.totalIncomingCalls || 0}</p>
          </div>
          <div className="bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Outgoing</p>
            <p className="text-3xl font-bold text-primary-900 mt-1">{customer.totalOutgoingCalls || 0}</p>
          </div>
          <div className="sm:col-span-2 bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Customer ID</p>
            <p className="font-mono text-sm text-primary-900 mt-1">{customer.customerId}</p>
          </div>
          <div className="bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Phone</p>
            <p className="font-mono text-sm text-primary-900 mt-1">{formatPhoneNumber(customer.phoneNumber)}</p>
          </div>
          <div className="bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Conversation Rate</p>
            <p className="text-3xl font-bold text-primary-900 mt-1">{customer.conversationRate !== undefined ? customer.conversationRate : '—'}</p>
          </div>
          <div className="sm:col-span-2 bg-primary-50 rounded-xl p-4">
            <p className="text-xs font-medium text-primary-500">Last Contacted</p>
            <p className="font-mono text-sm text-primary-900 mt-1">{customer.latestCallAt ? new Date(customer.latestCallAt).toLocaleString() : '—'}</p>
          </div>
        </div>

        {customer.conversationSummary && (
          <div className="mt-5 pt-5 border-t border-primary-200">
            <p className="text-xs font-medium text-primary-500 mb-2">Conversation Summary</p>
            <p className="text-sm text-primary-800 whitespace-pre-wrap bg-primary-50 p-3 rounded-xl">{customer.conversationSummary}</p>
          </div>
        )}
      </section>

      {/* Follow-up */}
      {followUp && (
        <section className="card card-elevated p-5 border-l-4 border-warning-500">
          <div className="flex items-center gap-2 mb-4">
            <svg className="w-5 h-5 text-warning-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <h2 className="heading-lg text-primary-900">Follow-up Required</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-warning-50 rounded-xl p-4">
              <p className="text-xs font-medium text-warning-600">Follow-up At</p>
              <p className="font-mono text-sm text-primary-900 mt-1">{followUp.followUpAt ? new Date(followUp.followUpAt).toLocaleString() : '—'}</p>
            </div>
            <div className="bg-warning-50 rounded-xl p-4">
              <p className="text-xs font-medium text-warning-600">Callback Reason</p>
              <p className="text-sm text-primary-800 mt-1">{followUp.callbackReason || '—'}</p>
            </div>
            <div className="bg-warning-50 rounded-xl p-4">
              <p className="text-xs font-medium text-warning-600">Next Action</p>
              <p className="text-sm text-primary-800 mt-1">{followUp.nextAction || '—'}</p>
            </div>
          </div>
        </section>
      )}

      {/* Latest Call */}
      {latestCall && (
        <section className="card card-elevated p-5">
          <h2 className="heading-lg text-primary-900 mb-5">Latest Call</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Call ID</p>
              <p className="font-mono text-sm text-primary-900 mt-1">{latestCall.callId}</p>
            </div>
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Direction</p>
              <p className="mt-1"><StatusBadge status={latestCall.direction} variant="dot" /></p>
            </div>
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Status</p>
              <p className="mt-1"><StatusBadge status={latestCall.status} variant="dot" /></p>
            </div>
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Interest</p>
              <p className="mt-1"><StatusBadge status={latestCall.interestStatus} variant="dot" /></p>
            </div>
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Outcome</p>
              <p className="mt-1"><StatusBadge status={latestCall.callOutcome} variant="dot" /></p>
            </div>
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Duration</p>
              <p className="font-mono text-sm text-primary-900 mt-1">{latestCall.durationSeconds ? `${Math.floor(latestCall.durationSeconds / 60)}m ${latestCall.durationSeconds % 60}s` : '—'}</p>
            </div>
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Started At</p>
              <p className="font-mono text-xs text-primary-900 mt-1">{latestCall.startedAt ? new Date(latestCall.startedAt).toLocaleString() : '—'}</p>
            </div>
            <div className="bg-primary-50 rounded-xl p-4">
              <p className="text-xs font-medium text-primary-500">Follow-up Required</p>
              <p className="mt-1"><StatusBadge status={latestCall.followUpRequired ? 'completed' : 'pending'} variant="dot" /></p>
            </div>
            {latestCall.summary && (
              <div className="lg:col-span-4 mt-4 pt-4 border-t border-primary-200">
                <p className="text-xs font-medium text-primary-500 mb-2">Summary</p>
                <p className="text-sm text-primary-800 whitespace-pre-wrap bg-primary-50 p-3 rounded-xl">{latestCall.summary}</p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Call History */}
      <section className="card card-elevated p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="heading-lg text-primary-900">Call History ({displayCalls.length})</h2>
          {allCalls.length > 20 && (
            <button
              onClick={() => navigate(viewAll ? `/customers/${customerId}` : `/customers/${customerId}?view=all`)}
              className="btn btn-ghost btn-sm"
            >
              {viewAll ? 'Show less (20)' : `View all ${allCalls.length} calls`}
            </button>
          )}
        </div>

        {displayCalls.length === 0 ? (
          <div className="empty-state">
            <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
            </svg>
            <p className="empty-state-title">No call history</p>
            <p className="empty-state-message">This customer has no recorded calls yet.</p>
          </div>
        ) : (
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-40">Date</th>
                  <th className="w-24">Direction</th>
                  <th className="w-24">Status</th>
                  <th className="w-32">Outcome</th>
                  <th className="w-24">Interest</th>
                  <th className="w-28">Duration</th>
                  <th>Follow-up</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary-100">
                {displayCalls.map(call => (
                  <tr key={call.callId} className="hover:bg-primary-50/50">
                    <td className="text-xs font-mono text-primary-700 whitespace-nowrap">
                      {call.startedAt ? new Date(call.startedAt).toLocaleString() : '—'}
                    </td>
                    <td><StatusBadge status={call.direction} variant="dot" /></td>
                    <td><StatusBadge status={call.status} variant="dot" /></td>
                    <td><StatusBadge status={call.callOutcome} variant="dot" /></td>
                    <td><StatusBadge status={call.interestStatus} variant="dot" /></td>
                    <td className="font-mono text-xs text-primary-500">
                      {call.durationSeconds ? `${Math.floor(call.durationSeconds / 60)}m ${call.durationSeconds % 60}s` : '—'}
                    </td>
                    <td>
                      {call.followUpRequired ? (
                        <span className="badge badge-info text-xs">{call.callbackStatus || 'Pending'}</span>
                      ) : (
                        <span className="text-xs text-primary-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function getInterestBadge(status) {
  const variants = {
    interested: 'badge-success',
    not_interested: 'badge-danger',
    uncertain: 'badge-warning',
  }
  return variants[status] || 'badge-neutral'
}