import { useEffect, useState, useCallback } from 'react'
import { callsApi } from '../api/calls'
import { CallTable } from '../components/CallTable'
import { StatusBadge } from '../components/StatusBadge'
import { Alert } from '../components/DNCAlert'

const DIRECTION_FILTERS = [
  { value: 'all', label: 'All Directions' },
  { value: 'outbound', label: 'Outbound' },
  { value: 'inbound', label: 'Inbound' },
]

const STATUS_FILTERS = [
  { value: 'all', label: 'All Status' },
  { value: 'created', label: 'Created' },
  { value: 'initiated', label: 'Initiated' },
  { value: 'ringing', label: 'Ringing' },
  { value: 'answered', label: 'Answered' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
  { value: 'no_answer', label: 'No Answer' },
]

export function CallHistory() {
  const [calls, setCalls] = useState([])
  const [stats, setStats] = useState(null)
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [search, setSearch] = useState('')
  const [directionFilter, setDirectionFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

  const fetchCalls = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const [data, statsData] = await Promise.all([
        callsApi.getCalls(pagination.limit, pagination.page),
        callsApi.getDashboardStats(),
      ])
      setCalls(data.calls || [])
      setStats(statsData.stats || {})
      setPagination(prev => ({
        ...prev,
        total: data.pagination?.total ?? 0,
        totalPages: data.pagination?.totalPages ?? 0,
      }))
    } catch (err) {
      setError(err.message || 'Failed to load call history')
    } finally {
      setLoading(false)
    }
  }, [pagination.limit, pagination.page])

  useEffect(() => {
    fetchCalls()
  }, [fetchCalls])

  const filteredCalls = calls.filter(call => {
    const matchesSearch = search
      ? (call.phoneNumber || '').toLowerCase().includes(search.toLowerCase()) ||
        (call.callId || '').toLowerCase().includes(search.toLowerCase())
      : true
    const matchesDirection = directionFilter === 'all' || call.direction === directionFilter
    const matchesStatus = statusFilter === 'all' || call.status === statusFilter
    return matchesSearch && matchesDirection && matchesStatus
  })

  // NOTE: Search and filters are client-side on the currently loaded page only.
  // For server-side search/filter, backend API would need to support query parameters.
  // Stats below use global totals from /api/call/stats (not page-level counts).
  const s = stats || {}
  const totalCalls = s.totalCalls ?? pagination.total
  const completedCalls = s.completedCalls ?? 0
  const failedCalls = s.failedCalls ?? 0
  const answeredCalls = s.answeredCalls ?? 0

  const handlePageChange = (page) => {
    setPagination(prev => ({ ...prev, page }))
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto py-8 space-y-6">
        <div className="page-header">
          <h1 className="page-title">Call History</h1>
          <p className="page-subtitle">View all past calls</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="card card-elevated p-5 skeleton-card" />
          ))}
        </div>
        <div className="card card-elevated p-5">
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-12 skeleton rounded-xl" />
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto py-8 space-y-6">
        <div className="page-header">
          <h1 className="page-title">Call History</h1>
          <p className="page-subtitle">View all past calls</p>
        </div>
        <Alert
          type="danger"
          title="Failed to load call history"
          message={error}
          onDismiss={() => { setError(null); fetchCalls() }}
        />
      </div>
    )
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="page-title">Call History</h1>
          <p className="page-subtitle">View all past calls</p>
        </div>
        <div className="relative w-full sm:w-80">
          <input
            type="text"
            placeholder="Search by call ID or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input"
            aria-label="Search calls by ID or phone number"
          />
        </div>
      </div>

      {/* Global Statistics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div className="card card-elevated p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-100 text-brand-600 flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
              </svg>
            </div>
            <div>
              <p className="text-xs font-medium text-primary-500">Total Calls</p>
              <p className="text-2xl font-bold text-primary-900 tabular-nums">{totalCalls.toLocaleString()}</p>
            </div>
          </div>
        </div>
        <div className="card card-elevated p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-success-100 text-success-600 flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div>
              <p className="text-xs font-medium text-primary-500">Completed</p>
              <p className="text-2xl font-bold text-success-700 tabular-nums">{completedCalls.toLocaleString()}</p>
            </div>
          </div>
        </div>
        <div className="card card-elevated p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-danger-100 text-danger-600 flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div>
              <p className="text-xs font-medium text-primary-500">Failed</p>
              <p className="text-2xl font-bold text-danger-700 tabular-nums">{failedCalls.toLocaleString()}</p>
            </div>
          </div>
        </div>
        <div className="card card-elevated p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-info-100 text-info-600 flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div>
              <p className="text-xs font-medium text-primary-500">Answered</p>
              <p className="text-2xl font-bold text-info-700 tabular-nums">{answeredCalls.toLocaleString()}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filters & Search Note */}
      <div className="card card-elevated p-5">
        <div className="mb-4">
          <p className="text-xs text-primary-500 bg-primary-50 px-3 py-1.5 rounded-lg inline-flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            Search and filters apply to the current page only. For full dataset filtering, backend API would need query parameter support.
          </p>
        </div>

        <div className="flex flex-wrap gap-4 mb-4">
          <div className="flex items-center gap-2">
            <label className="text-sm font-medium text-primary-700 whitespace-nowrap">Direction:</label>
            <div className="flex gap-1" role="group" aria-label="Direction filter">
              {DIRECTION_FILTERS.map(f => (
                <button
                  key={f.value}
                  onClick={() => setDirectionFilter(f.value)}
                  className={`btn btn-sm ${directionFilter === f.value ? 'btn-primary' : 'btn-outline'}`}
                  aria-pressed={directionFilter === f.value}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-sm font-medium text-primary-700 whitespace-nowrap">Status:</label>
            <div className="flex gap-1 flex-wrap" role="group" aria-label="Status filter">
              {STATUS_FILTERS.map(f => (
                <button
                  key={f.value}
                  onClick={() => setStatusFilter(f.value)}
                  className={`btn btn-sm ${statusFilter === f.value ? 'btn-primary' : 'btn-outline'}`}
                  aria-pressed={statusFilter === f.value}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <CallTable
          calls={filteredCalls}
          loading={false}
          emptyMessage="No calls found matching your filters."
        />
      </div>

      {/* Pagination */}
      {pagination.totalPages > 1 && (
        <nav className="flex items-center justify-between px-4 py-3 border-t border-primary-200" aria-label="Pagination">
          <p className="text-sm text-primary-500">
            Showing {((pagination.page - 1) * pagination.limit) + 1} to {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} calls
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
  )
}