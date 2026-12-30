import { useState } from 'react'
import { StatusBadge } from './StatusBadge'
import { formatPhoneNumber } from '../utils/phone'

export function CallTable({ calls, loading, emptyMessage = 'No calls found' }) {
  const [expandedCallId, setExpandedCallId] = useState(null)

  const toggleExpand = (callId) => {
    setExpandedCallId((current) => current === callId ? null : callId)
  }

  const formatTimestamp = (dateString) => {
    if (!dateString) return '—'
    return new Date(dateString).toLocaleString()
  }

  const formatDuration = (seconds) => {
    if (!seconds || seconds <= 0) return '—'
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}m ${secs}s`
  }

  if (loading) {
    return (
      <div className="card card-elevated p-5">
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-12 skeleton rounded-xl" />
          ))}
        </div>
      </div>
    )
  }

  if (!calls || calls.length === 0) {
    return (
      <div className="card card-elevated p-8 text-center">
        <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
        </svg>
        <p className="empty-state-title">No calls found</p>
        <p className="empty-state-message">{emptyMessage}</p>
      </div>
    )
  }

  return (
    <div className="card card-elevated overflow-hidden">
      <div className="table-container">
        <table className="table">
          <thead>
            <tr>
              <th className="w-36">Time</th>
              <th className="w-24">Direction</th>
              <th>Number</th>
              <th className="w-28">Status</th>
              <th className="w-24">Duration</th>
              <th className="w-32">Outcome</th>
              <th className="w-32">Interest</th>
              <th className="w-28">Follow-up</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-primary-100">
            {calls.map((call) => (
              <>
                <tr
                  key={`${call.callId}-row`}
                  className="hover:bg-primary-50/50 cursor-pointer"
                  onClick={() => toggleExpand(call.callId)}
                >
                  <td className="text-xs font-mono text-primary-600 whitespace-nowrap">
                    {formatTimestamp(call.startedAt)}
                  </td>
                  <td>
                    <span className={`badge ${call.direction === 'outbound' ? 'badge-info' : 'badge-success'}`}>
                      {call.direction}
                    </span>
                  </td>
                  <td className="font-mono text-sm text-primary-900">{formatPhoneNumber(call.phoneNumber)}</td>
                  <td><StatusBadge status={call.status} variant="dot" /></td>
                  <td className="font-mono text-xs text-primary-500">{formatDuration(call.durationSeconds)}</td>
                  <td>
                    {call.callOutcome ? (
                      <StatusBadge status={call.callOutcome} variant="dot" />
                    ) : (
                      <span className="text-xs text-primary-400">—</span>
                    )}
                  </td>
                  <td>
                    {call.interestStatus ? (
                      <StatusBadge status={call.interestStatus} variant="dot" />
                    ) : (
                      <span className="text-xs text-primary-400">—</span>
                    )}
                  </td>
                  <td>
                    {call.followUpRequired ? (
                      <span className="badge badge-info text-xs">{call.callbackStatus || 'Pending'}</span>
                    ) : (
                      <span className="text-xs text-primary-400">—</span>
                    )}
                  </td>
                  <td>
                    {call.summary || (call.conversation && call.conversation.length > 0) ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleExpand(call.callId)
                        }}
                        className="btn btn-ghost btn-sm"
                      >
                        {expandedCallId === call.callId ? 'Hide Details' : call.summary ? 'View Summary' : 'View Transcript'}
                      </button>
                    ) : (
                      <span className="text-xs text-primary-400">No summary</span>
                    )}
                  </td>
                </tr>

                {expandedCallId === call.callId && (
                  <tr key={`${call.callId}-expanded`} className="bg-primary-50/30">
                    <td colSpan={8} className="px-4 py-4">
                      <div className="bg-white rounded-xl border border-primary-200 p-4 space-y-5">
                        {/* SUMMARY SECTION */}
                        {call.summary && (
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <h4 className="heading-sm text-primary-900">Call Summary</h4>
                              <StatusBadge status={call.summaryStatus} variant="dot" />
                            </div>
                            <div className="prose prose-sm max-w-none text-primary-800 whitespace-pre-wrap bg-primary-50 p-3 rounded-xl">
                              {call.summary}
                            </div>
                          </div>
                        )}

                        {/* TRANSCRIPT SECTION */}
                        {call.conversation && call.conversation.length > 0 && (
                          <div>
                            <h4 className="heading-sm text-primary-900 mb-3">Full Transcript</h4>
                            <div className="space-y-2 max-h-96 overflow-auto scrollbar-thin">
                              {call.conversation.map((msg, i) => {
                                const speaker = msg.type === 'user' ? 'Customer' : 'AI Agent'
                                const statusLabel = msg.status === 'completed' ? '✓' : msg.status === 'interrupted' ? '⚠' : '⋯'
                                let timeLabel = ''
                                if (call.startedAt && msg.timestamp) {
                                  const elapsedMs = msg.timestamp - new Date(call.startedAt).getTime()
                                  if (elapsedMs >= 0) {
                                    const m = Math.floor(elapsedMs / 60000)
                                    const s = Math.floor((elapsedMs % 60000) / 1000)
                                    timeLabel = `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}] `
                                  }
                                }
                                const key = msg.eventSequence != null ? `msg-${msg.eventSequence}` : `msg-fallback-${i}`
                                const isCustomer = msg.type === 'user'
                                return (
                                  <div key={key} className={`flex gap-3 p-3 rounded-xl ${isCustomer ? 'bg-green-50' : 'bg-blue-50'}`}>
                                    <div className="flex-shrink-0 w-28">
                                      <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${isCustomer ? 'badge-success' : 'badge-info'}`}>
                                        {speaker}
                                      </span>
                                      {timeLabel && <span className="block text-xs text-primary-400 mt-1">{timeLabel}</span>}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <p className="font-medium text-primary-900 text-sm">{msg.text}</p>
                                      <div className="flex items-center gap-2 mt-1">
                                        <span className="text-xs text-primary-400">{statusLabel}</span>
                                        {msg.languageCode && <span className="text-xs text-primary-400 bg-primary-100 px-2 py-0.5 rounded">{msg.languageCode}</span>}
                                        {msg.turnId != null && <span className="text-xs text-primary-400">Turn {msg.turnId}</span>}
                                      </div>
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}