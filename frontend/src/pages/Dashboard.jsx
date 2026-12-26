import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { callsApi } from '../api/calls'
import { StatusBadge } from '../components/StatusBadge'
import { formatPhoneNumber } from '../utils/phone'

const statConfig = [
  { key: 'totalCalls', label: 'Total Calls', href: '/history', color: 'brand', icon: 'M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5 4.085 5 1.576 5.466 1 6.248c.265 3.34 2.273 5.904 5 6.757m8-11c-1.746 0-3.332.477-4.5 1.244m8.338 1.244c1.216 0 2.348.204 3.162.694.326.195.515.475.591.807m-6.842-1.58c.328-.044.658-.082.99-.082m-1.72 0c-.332 0-.662.038-.99.082m-3.162.694c.814-.49 1.946-.694 3.162-.694m0 13c-1.608 0-3.131-.845-4.174-2.073m10.174 2.073C17.923 20.287 19 18.146 19 16.5c0-2.084-1.076-4-2.668-5.332m-9.332 5.332c-1.592 0-2.668-3.248-2.668-5.332 0-1.646 1.076-3.787 2.668-6.012' },
  { key: 'completedCalls', label: 'Completed', href: '/history', color: 'success', icon: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z' },
  { key: 'answeredCalls', label: 'Answered', href: '/history', color: 'info', icon: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z' },
  { key: 'missedCalls', label: 'Missed', href: '/history', color: 'warning', icon: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z' },
  { key: 'failedCalls', label: 'Failed', href: '/history', color: 'danger', icon: 'M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z' },
  { key: 'totalCustomers', label: 'Total Customers', href: '/customers', color: 'brand', icon: 'M12 4.354a4 4 0 110 8 4 4 0 010-8zM3 8.062v9M16 8.062v9M4.135 8.062l1.624 4.26M16.498 8.062l-1.624 4.26' },
  { key: 'interestedCustomers', label: 'Interested', href: '/customers', color: 'success', icon: 'M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  { key: 'notInterestedCustomers', label: 'Not Interested', href: '/customers', color: 'danger', icon: 'M14.828 14.828a4 4 0 01-5.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  { key: 'activeCampaigns', label: 'Active Campaigns', href: '/campaigns', color: 'info', icon: 'M19.428 15.428a2 2 0 01-2.828 0L16.172 13H20a2 2 0 002-2V6a2 2 0 00-2-2H3.586a2 2 0 00-2 2v8a2 2 0 002 2h4.6l-1.414 1.414a2 2 0 01-2.828 0L3 15.428V17a2 2 0 002 2h14a2 2 0 002-2v-1.572z' },
  { key: 'completedCampaigns', label: 'Completed Campaigns', href: '/campaigns', color: 'brand', icon: 'M13 10V3L4 14h7v7l9-11h-7z' },
]

const colorClasses = {
  brand: 'bg-brand-50 text-brand-600',
  success: 'bg-success-50 text-success-600',
  warning: 'bg-warning-50 text-warning-600',
  danger: 'bg-danger-50 text-danger-600',
  info: 'bg-info-50 text-info-600',
}

export function Dashboard() {
  const [stats, setStats] = useState(null)
  const [recentCalls, setRecentCalls] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false

    async function loadData() {
      try {
        setLoading(true)
        setError(null)

        const [statsRes, callsRes] = await Promise.all([
          callsApi.getDashboardStats(),
          callsApi.getCalls(10, 1),
        ])

        if (cancelled) return

        setStats(statsRes.stats || {})
        setRecentCalls(callsRes.calls || [])
      } catch (err) {
        if (cancelled) return
        setError(err.message || 'Failed to load dashboard data')
        setStats(null)
        setRecentCalls([])
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    loadData()
    return () => { cancelled = true }
  }, [])

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="page-header">
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">Overview of your call activity</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(9)].map((_, i) => (
            <div key={i} className="card card-elevated p-5 skeleton-card" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="card card-elevated p-5">
            <div className="space-y-3">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-20 skeleton rounded-xl" />
              ))}
            </div>
          </div>
          <div className="card card-elevated p-5 skeleton-card" />
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="space-y-6">
        <div className="page-header">
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">Overview of your call activity</p>
        </div>
        <Alert type="danger" title="Failed to load dashboard" message={error} onDismiss={() => { setError(null); window.location.reload() }} />
      </div>
    )
  }

  const s = stats || {}

  return (
    <div className="space-y-6">
      <div className="page-header">
        <h1 className="page-title">Dashboard</h1>
        <p className="page-subtitle">Overview of your call activity</p>
      </div>

      {/* Statistics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statConfig.map((stat) => {
          const value = s[stat.key] ?? 0
          const colorClass = colorClasses[stat.color] || colorClasses.brand
          return (
            <Link key={stat.key} to={stat.href} className="card card-hover p-5 group">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-primary-500 truncate">{stat.label}</p>
                  <p className="text-2xl font-bold text-primary-900 mt-1 tabular-nums">{value.toLocaleString()}</p>
                </div>
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${colorClass} group-hover:scale-105 transition-transform duration-200`}>
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={stat.icon} />
                  </svg>
                </div>
              </div>
            </Link>
          )
        })}
      </div>

      {/* Quick Actions & Recent Calls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Quick Actions */}
        <section className="card card-elevated p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="heading-sm text-primary-900">Quick Actions</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Link to="/call/new" className="card card-hover p-4 flex flex-col items-center text-center gap-3 group">
              <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-600 flex items-center justify-center group-hover:bg-brand-200 transition-colors duration-200">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                </svg>
              </div>
              <div>
                <p className="font-medium text-primary-900">New Outbound Call</p>
                <p className="text-xs text-primary-500">Initiate a single call</p>
              </div>
            </Link>
            <Link to="/campaigns" className="card card-hover p-4 flex flex-col items-center text-center gap-3 group">
              <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-600 flex items-center justify-center group-hover:bg-brand-200 transition-colors duration-200">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
              </div>
              <div>
                <p className="font-medium text-primary-900">Bulk Campaign</p>
                <p className="text-xs text-primary-500">Create &amp; manage campaigns</p>
              </div>
            </Link>
            <Link to="/history" className="card card-hover p-4 flex flex-col items-center text-center gap-3 group">
              <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-600 flex items-center justify-center group-hover:bg-brand-200 transition-colors duration-200">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 012-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <div>
                <p className="font-medium text-primary-900">Call History</p>
                <p className="text-xs text-primary-500">View all past calls</p>
              </div>
            </Link>
            <Link to="/customers" className="card card-hover p-4 flex flex-col items-center text-center gap-3 group">
              <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-600 flex items-center justify-center group-hover:bg-brand-200 transition-colors duration-200">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656-.126-1.283-.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
              </div>
              <div>
                <p className="font-medium text-primary-900">Customers</p>
                <p className="text-xs text-primary-500">Manage customer records</p>
              </div>
            </Link>
            <Link to="/live-monitor" className="card card-hover p-4 flex flex-col items-center text-center gap-3 group">
              <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-600 flex items-center justify-center group-hover:bg-brand-200 transition-colors duration-200">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                </svg>
              </div>
              <div>
                <p className="font-medium text-primary-900">Live Monitor</p>
                <p className="text-xs text-primary-500">Real-time call monitoring</p>
              </div>
            </Link>
          </div>
        </section>

        {/* Recent Calls */}
        <section className="card card-elevated p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="heading-sm text-primary-900">Recent Calls</h2>
            <Link to="/history" className="btn btn-ghost btn-sm">View all</Link>
          </div>
          {recentCalls.length === 0 ? (
            <div className="empty-state">
              <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
              </svg>
              <p className="empty-state-title">No calls yet</p>
              <p className="empty-state-message">Start by making an outbound call.</p>
              <Link to="/call/new" className="empty-state-action">Make your first call</Link>
            </div>
          ) : (
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th className="w-24">Time</th>
                    <th className="w-20">Direction</th>
                    <th>Number</th>
                    <th className="w-32">Status</th>
                    <th className="w-36">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-primary-100">
                  {recentCalls.slice(0, 5).map((call) => (
                    <tr key={call.callId}>
                      <td className="text-xs font-mono text-primary-600 whitespace-nowrap">
                        {call.startedAt ? new Date(call.startedAt).toLocaleString() : '—'}
                      </td>
                      <td>
                        <span className={`badge ${call.direction === 'outbound' ? 'badge-info' : 'badge-success'}`}>
                          {call.direction}
                        </span>
                      </td>
                      <td className="font-mono text-sm text-primary-900">{formatPhoneNumber(call.phoneNumber)}</td>
                      <td><StatusBadge status={call.status} variant="dot" /></td>
                      <td>
                        {call.callOutcome ? (
                          <StatusBadge status={call.callOutcome} variant="dot" />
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
    </div>
  )
}