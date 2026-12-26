export function StatusBadge({ status, variant = 'default' }) {
  const colors = {
    // Call status
    created: { default: 'badge-neutral', dot: 'bg-primary-400' },
    initiated: { default: 'badge-info', dot: 'bg-info-500' },
    ringing: { default: 'badge-warning', dot: 'bg-warning-500' },
    answered: { default: 'badge-success', dot: 'bg-success-500' },
    completed: { default: 'badge-success', dot: 'bg-success-600' },
    failed: { default: 'badge-danger', dot: 'bg-danger-500' },
    no_answer: { default: 'badge-warning', dot: 'bg-warning-500' },

    // Bulk campaign status
    running: { default: 'badge-success', dot: 'bg-success-500' },
    paused: { default: 'badge-warning', dot: 'bg-warning-500' },
    cancelling: { default: 'badge-warning', dot: 'bg-warning-500' },
    cancelled: { default: 'badge-neutral', dot: 'bg-primary-400' },

    // Call outcome
    normal: { default: 'badge-neutral', dot: 'bg-primary-400' },
    callback_requested: { default: 'badge-info', dot: 'bg-info-500' },
    demo_visit_confirmed: { default: 'bg-purple-100 text-purple-700', dot: 'bg-purple-500' },
    not_interested: { default: 'badge-danger', dot: 'bg-danger-500' },
    no_response: { default: 'badge-warning', dot: 'bg-warning-500' },

    // Summary status
    pending: { default: 'badge-warning', dot: 'bg-warning-500' },

    // Follow-up status
    followup_completed: { default: 'badge-success', dot: 'bg-success-500' },
    processing: { default: 'badge-info', dot: 'bg-info-500' },
  }

  const config = colors[status] || { default: 'badge-neutral', dot: 'bg-primary-400' }
  const label = status?.replace(/_/g, ' ')?.replace(/\b\w/g, (l) => l.toUpperCase()) || '—'

  if (variant === 'dot') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium">
        <span className={`w-1.5 h-1.5 rounded-full ${config.dot}`} aria-hidden="true" />
        <span className="text-primary-700">{label}</span>
      </span>
    )
  }

  return (
    <span className={`badge ${config.default}`}>
      {label}
    </span>
  )
}