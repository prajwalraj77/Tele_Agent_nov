import { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { customersApi } from '../api/customers'
import { formatPhoneNumber } from '../utils/phone'
import { StatusBadge } from '../components/StatusBadge'
import { Alert } from '../components/DNCAlert'

export function Customers() {
  const [view, setView] = useState('customers')
  const [customers, setCustomers] = useState([])
  const [followUps, setFollowUps] = useState([])
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 0 })
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const fetchCustomers = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const data = await customersApi.getCustomers(pagination.limit, pagination.page)
      setCustomers(data.customers || [])
      setPagination(prev => ({
        ...prev,
        total: data.pagination?.total ?? 0,
        totalPages: data.pagination?.totalPages ?? 0,
      }))
    } catch (err) {
      setError(err.message || 'Failed to load customers')
    } finally {
      setLoading(false)
    }
  }, [pagination.limit, pagination.page])

  const fetchFollowUps = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const data = await customersApi.getFollowUps(pagination.limit, pagination.page)
      setFollowUps(data.followUps || [])
      setPagination(prev => ({
        ...prev,
        total: data.pagination?.total ?? 0,
        totalPages: data.pagination?.totalPages ?? 0,
      }))
    } catch (err) {
      setError(err.message || 'Failed to load follow-ups')
    } finally {
      setLoading(false)
    }
  }, [pagination.limit, pagination.page])

  useEffect(() => {
    if (view === 'customers') {
      fetchCustomers()
    } else {
      fetchFollowUps()
    }
  }, [view, fetchCustomers, fetchFollowUps])

  const handleSearch = (e) => {
    const value = e.target.value.toLowerCase()
    setSearch(value)
    if (!value) {
      if (view === 'customers') fetchCustomers()
      else fetchFollowUps()
    }
  }

  const filteredCustomers = view === 'customers'
    ? customers.filter(c => {
        const name = (c.name || '').toLowerCase()
        const phone = (c.phone || '').toLowerCase()
        return name.includes(search) || phone.includes(search)
      })
    : followUps.filter(c => {
        const name = (c.name || '').toLowerCase()
        const phone = (c.phone || '').toLowerCase()
        return name.includes(search) || phone.includes(search)
      })

  const handlePageChange = (page) => {
    setPagination(prev => ({ ...prev, page }))
  }

  const handleViewChange = (newView) => {
    setView(newView)
    setPagination(prev => ({ ...prev, page: 1 }))
    setSearch('')
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto py-8 space-y-6">
        <div className="page-header">
          <h1 className="page-title">Customers</h1>
          <p className="page-subtitle">Manage your customer records</p>
        </div>
        <div className="card card-elevated p-5 skeleton-card" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto py-8 space-y-6">
        <div className="page-header">
          <h1 className="page-title">Customers</h1>
          <p className="page-subtitle">Manage your customer records</p>
        </div>
        <Alert
          type="danger"
          title="Failed to load customers"
          message={error}
          onDismiss={() => { setError(null); fetchCustomers() }}
        />
      </div>
    )
  }

  const getInterestBadge = (status) => {
    const variants = {
      interested: 'badge-success',
      not_interested: 'badge-danger',
      uncertain: 'badge-warning',
    }
    return variants[status] || 'badge-neutral'
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="page-title">Customers</h1>
          <p className="page-subtitle">Manage your customer records</p>
        </div>
        <div className="relative w-full sm:w-80">
          <input
            type="text"
            placeholder="Search by name or phone..."
            value={search}
            onChange={handleSearch}
            className="input"
            aria-label="Search customers by name or phone"
          />
        </div>
      </div>

      {/* View Tabs */}
      <div className="flex gap-1 bg-primary-100 rounded-lg p-1" role="tablist" aria-label="Customer view">
        <button
          role="tab"
          aria-selected={view === 'customers'}
          onClick={() => handleViewChange('customers')}
          className={`px-4 py-2 rounded-md text-sm font-medium transition ${
            view === 'customers'
              ? 'bg-white text-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900'
          }`}
        >
          All Customers
        </button>
        <button
          role="tab"
          aria-selected={view === 'followups'}
          onClick={() => handleViewChange('followups')}
          className={`px-4 py-2 rounded-md text-sm font-medium transition ${
            view === 'followups'
              ? 'bg-white text-primary-900 shadow-sm'
              : 'text-primary-600 hover:text-primary-900'
          }`}
        >
          Follow-ups
        </button>
      </div>

      {filteredCustomers.length === 0 && !search ? (
        <div className="card card-elevated p-12 text-center">
          {view === 'customers' ? (
            <>
              <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21-3.582-4-8-4S0 4.79 0 7z" />
              </svg>
              <h3 className="empty-state-title">No customers yet</h3>
              <p className="empty-state-message">Start making calls to build your customer list.</p>
            </>
          ) : (
            <>
              <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <h3 className="empty-state-title">No follow-ups pending</h3>
              <p className="empty-state-message">All customers are up to date.</p>
            </>
          )}
        </div>
      ) : (
        <>
          {search && filteredCustomers.length === 0 && (
            <div className="card card-elevated p-8 text-center">
              <p className="text-primary-500">No results found matching "{search}"</p>
              <button
                onClick={() => setSearch('')}
                className="btn btn-ghost btn-sm mt-4"
              >
                Clear search
              </button>
            </div>
          )}

          <div className="card card-elevated overflow-hidden">
            <div className="table-container">
              <table className="table">
                <thead>
                  {view === 'customers' ? (
                    <tr>
                      <th className="w-1/3">Name</th>
                      <th>Phone</th>
                      <th className="w-28">Interest</th>
                      <th className="w-24">Score</th>
                      <th className="w-20">Total Calls</th>
                      <th className="w-24">Incoming</th>
                      <th className="w-24">Outgoing</th>
                      <th className="w-20">DNC</th>
                      <th className="w-20"></th>
                    </tr>
                  ) : (
                    <tr>
                      <th className="w-1/3">Name</th>
                      <th>Phone</th>
                      <th className="w-36">Follow-up At</th>
                      <th className="w-32">Follow-up Date</th>
                      <th>Latest Call</th>
                      <th>Next Action</th>
                      <th className="w-20"></th>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-primary-100">
                  {filteredCustomers.map(c => {
                    if (view === 'customers') {
                      return (
                        <tr key={c.customerId} className="hover:bg-primary-50/50">
                          <td className="font-medium text-primary-900">{c.name || '—'}</td>
                          <td className="font-mono text-sm text-primary-700">{formatPhoneNumber(c.phone)}</td>
                          <td>
                            <StatusBadge status={c.interestStatus} variant="dot" />
                          </td>
                          <td>
                            {c.interestScore !== null && c.interestScore !== undefined ? (
                              <span className={`font-mono ${c.interestScore > 50 ? 'text-success-700' : c.interestScore === 0 ? 'text-danger-700' : 'text-primary-900'}`}>
                                {c.interestScore}
                              </span>
                            ) : (
                              <span className="text-xs text-primary-400">—</span>
                            )}
                          </td>
                          <td className="text-sm text-primary-700">{c.totalCalls || 0}</td>
                          <td className="text-sm text-primary-700">{c.totalIncomingCalls || 0}</td>
                          <td className="text-sm text-primary-700">{c.totalOutgoingCalls || 0}</td>
                          <td>
                            {c.doNotCall ? (
                              <span className="badge badge-danger text-xs">Yes</span>
                            ) : (
                              <span className="text-xs text-primary-400">No</span>
                            )}
                          </td>
                          <td>
                            <Link to={`/customers/${c.customerId}`} className="btn btn-ghost btn-sm">View</Link>
                          </td>
                        </tr>
                      )
                    } else {
                      const latestCall = c.latestCall
                      return (
                        <tr key={c.customerId} className="hover:bg-primary-50/50">
                          <td className="font-medium text-primary-900">{c.name || '—'}</td>
                          <td className="font-mono text-sm text-primary-700">{formatPhoneNumber(c.phone)}</td>
                          <td className="text-sm text-primary-700">
                            {c.followUpAt ? new Date(c.followUpAt).toLocaleString() : '—'}
                          </td>
                          <td className="text-sm text-primary-700">
                            {c.followUpDate ? new Date(c.followUpDate).toLocaleDateString() : '—'}
                          </td>
                          <td>
                            {latestCall ? (
                              <div>
                                <p className="font-mono text-xs text-primary-900">{latestCall.callId}</p>
                                <p className="text-xs text-primary-500">
                                  <span className={`badge ${latestCall.direction === 'outbound' ? 'badge-info' : 'badge-success'}`}>
                                    {latestCall.direction}
                                  </span>
                                  <span className="ml-1">{latestCall.status}</span>
                                </p>
                              </div>
                            ) : (
                              <span className="text-xs text-primary-400">—</span>
                            )}
                          </td>
                          <td className="text-sm text-primary-700">{c.nextAction || '—'}</td>
                          <td>
                            <Link to={`/customers/${c.customerId}`} className="btn btn-ghost btn-sm">View</Link>
                          </td>
                        </tr>
                      )
                    }
                  })}
                </tbody>
              </table>
            </div>

            {pagination.totalPages > 1 && (
              <nav className="flex items-center justify-between px-4 py-3 border-t border-primary-200" aria-label="Pagination">
                <p className="text-sm text-primary-500">
                  Showing {((pagination.page - 1) * pagination.limit) + 1} to {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} {view === 'customers' ? 'customers' : 'follow-ups'}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => pagination.page > 1 && handlePageChange(pagination.page - 1)}
                    disabled={pagination.page === 1}
                    className="btn btn-outline btn-sm"
                    aria-label="Previous page"
                  >
                    Previous
                  </button>
                  <button
                    onClick={() => pagination.page < pagination.totalPages && handlePageChange(pagination.page + 1)}
                    disabled={pagination.page === pagination.totalPages}
                    className="btn btn-outline btn-sm"
                    aria-label="Next page"
                  >
                    Next
                  </button>
                </div>
              </nav>
            )}
          </div>
        </>
      )}
    </div>
  )
}