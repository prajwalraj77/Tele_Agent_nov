import { StatusBadge } from './StatusBadge'
import { formatPhoneNumber } from '../utils/phone'

function toFiniteNumber(value, fallback = 0) {
  const num = Number(value)
  return Number.isFinite(num) ? num : fallback
}

export function CampaignCard({ campaign, onStart, onPause, onResume, onCancel, onViewCalls, loadingAction }) {
  // Normalize numeric fields to prevent NaN
  const totalNumbers = toFiniteNumber(campaign.totalNumbers)
  const processedCount = toFiniteNumber(campaign.processedCount)
  const answeredCount = toFiniteNumber(campaign.answeredCount)
  const failedCount = toFiniteNumber(campaign.failedCount)
  const noAnswerCount = toFiniteNumber(campaign.noAnswerCount)
  const persistenceFailedCount = toFiniteNumber(campaign.persistenceFailedCount)

  const progress = totalNumbers > 0
    ? Math.min(100, Math.max(0, Math.round((processedCount / totalNumbers) * 100)))
    : 0

  const phoneNumbersCount = Array.isArray(campaign.phoneNumbers) ? campaign.phoneNumbers.length : 0

  const isRunning = campaign.status === 'running'
  const isPaused = campaign.status === 'paused'
  const isCompleted = campaign.status === 'completed'
  const isCancelled = campaign.status === 'cancelled'
  const isFailed = campaign.status === 'failed'

  const statusConfig = {
    created: { label: 'Created', variant: 'neutral' },
    running: { label: 'Running', variant: 'success' },
    paused: { label: 'Paused', variant: 'warning' },
    cancelling: { label: 'Cancelling', variant: 'warning' },
    completed: { label: 'Completed', variant: 'success' },
    failed: { label: 'Failed', variant: 'danger' },
    cancelled: { label: 'Cancelled', variant: 'neutral' },
  }

  const currentStatus = statusConfig[campaign.status] || { label: campaign.status, variant: 'neutral' }

  return (
    <article className="card card-hover p-5">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex-1 min-w-0">
          <h3 className="heading-sm text-primary-900 truncate">{campaign.name || 'Unnamed Campaign'}</h3>
          <p className="text-sm font-mono text-primary-500 mt-1">{campaign.bulkId}</p>
        </div>
        <span className={`badge badge-${currentStatus.variant} flex-shrink-0`}>{currentStatus.label}</span>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-4">
        <div className="bg-primary-50 rounded-xl p-3">
          <p className="text-xs font-medium text-primary-500">Total</p>
          <p className="text-xl font-bold text-primary-900 mt-0.5 tabular-nums">{totalNumbers}</p>
        </div>
        <div className="bg-primary-50 rounded-xl p-3">
          <p className="text-xs font-medium text-primary-500">Processed</p>
          <p className="text-xl font-bold text-primary-900 mt-0.5 tabular-nums">{processedCount}</p>
        </div>
        <div className="bg-success-50 rounded-xl p-3">
          <p className="text-xs font-medium text-success-600">Answered</p>
          <p className="text-xl font-bold text-success-700 mt-0.5 tabular-nums">{answeredCount}</p>
        </div>
        <div className="bg-danger-50 rounded-xl p-3">
          <p className="text-xs font-medium text-danger-600">Failed</p>
          <p className="text-xl font-bold text-danger-700 mt-0.5 tabular-nums">{failedCount}</p>
        </div>
        <div className="bg-warning-50 rounded-xl p-3">
          <p className="text-xs font-medium text-warning-600">No Answer</p>
          <p className="text-xl font-bold text-warning-700 mt-0.5 tabular-nums">{noAnswerCount}</p>
        </div>
        <div className="bg-info-50 rounded-xl p-3">
          <p className="text-xs font-medium text-info-600">Persistence Failed</p>
          <p className="text-xl font-bold text-info-700 mt-0.5 tabular-nums">{persistenceFailedCount}</p>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mb-4">
        <div className="flex justify-between text-xs mb-1.5">
          <span className="text-primary-500">Progress</span>
          <span className="font-medium text-primary-900">{progress}%</span>
        </div>
        <div className="h-2 bg-primary-200 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isRunning ? 'bg-success-500' : isPaused ? 'bg-warning-500' : isCompleted ? 'bg-success-600' : isCancelled ? 'bg-primary-400' : 'bg-brand-500'
            }`}
            style={{ width: `${progress}%` }}
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Campaign progress"
          />
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        {campaign.status === 'created' && (
          <button
            onClick={() => onStart(campaign.bulkId)}
            disabled={loadingAction === campaign.bulkId}
            className="btn btn-success btn-sm flex-1 min-w-[120px]"
          >
            {loadingAction === campaign.bulkId ? (
              <span className="flex items-center justify-center gap-2">
                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                Starting...
              </span>
            ) : (
              'Start Campaign'
            )}
          </button>
        )}

        {campaign.status === 'running' && (
          <>
            <button
              onClick={() => onPause(campaign.bulkId)}
              disabled={loadingAction === campaign.bulkId}
              className="btn btn-warning btn-sm flex-1 min-w-[120px]"
            >
              Pause
            </button>
            <button
              onClick={() => onCancel(campaign.bulkId)}
              disabled={loadingAction === campaign.bulkId}
              className="btn btn-danger btn-sm flex-1 min-w-[120px]"
            >
              Cancel
            </button>
          </>
        )}

        {campaign.status === 'paused' && (
          <>
            <button
              onClick={() => onResume(campaign.bulkId)}
              disabled={loadingAction === campaign.bulkId}
              className="btn btn-success btn-sm flex-1 min-w-[120px]"
            >
              Resume
            </button>
            <button
              onClick={() => onCancel(campaign.bulkId)}
              disabled={loadingAction === campaign.bulkId}
              className="btn btn-danger btn-sm flex-1 min-w-[120px]"
            >
              Cancel
            </button>
          </>
        )}

        {(isCompleted || isCancelled || isFailed) && (
          <button
            onClick={() => onViewCalls(campaign.bulkId)}
            className="btn btn-outline btn-sm flex-1 min-w-[120px]"
          >
            View Calls
          </button>
        )}

        {campaign.status !== 'completed' && campaign.status !== 'cancelled' && campaign.status !== 'failed' && (
          <button
            onClick={() => onViewCalls(campaign.bulkId)}
            className="btn btn-outline btn-sm flex-1 min-w-[120px]"
          >
            View Calls
          </button>
        )}
      </div>

      {/* Expandable Numbers List */}
      {phoneNumbersCount > 0 && (
        <details className="mt-4 group">
          <summary className="btn btn-ghost btn-sm w-full justify-start">
            <span className="flex items-center gap-1">
              Show Recipients ({phoneNumbersCount})
              <svg className="w-4 h-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </span>
          </summary>
          <div className="mt-3 p-3 bg-primary-50 rounded-xl max-h-64 overflow-auto scrollbar-thin">
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th className="w-8">#</th>
                    <th>Number</th>
                    <th className="w-32">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-primary-100">
                  {(Array.isArray(campaign.phoneNumbers) ? campaign.phoneNumbers.slice(0, 50) : []).map((num, idx) => (
                    <tr key={idx} className="hover:bg-primary-50/50">
                      <td className="text-xs text-primary-400">{idx + 1}</td>
                      <td className="font-mono text-sm text-primary-900">{formatPhoneNumber(num.normalized)}</td>
                      <td><StatusBadge status={num.status} variant="dot" /></td>
                    </tr>
                  ))}
                  {phoneNumbersCount > 50 && (
                    <tr>
                      <td colSpan={3} className="py-2 text-center text-xs text-primary-500">
                        ... and {phoneNumbersCount - 50} more
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      )}
    </article>
  )
}