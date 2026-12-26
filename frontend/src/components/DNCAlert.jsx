import { useState } from 'react'

export function Alert({ type = 'info', title, message, code, onDismiss, children }) {
  const [visible, setVisible] = useState(true)

  if (!visible) return null

  const typeStyles = {
    info: 'alert-info',
    success: 'alert-success',
    warning: 'alert-warning',
    danger: 'alert-danger',
  }

  const typeIcons = {
    info: (
      <svg className="alert-icon" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
      </svg>
    ),
    success: (
      <svg className="alert-icon" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
      </svg>
    ),
    warning: (
      <svg className="alert-icon" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
      </svg>
    ),
    danger: (
      <svg className="alert-icon" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
      </svg>
    ),
  }

  return (
    <div className={`alert ${typeStyles[type]} mb-4`} role="alert">
      {typeIcons[type]}
      <div className="alert-content">
        {title && <p className="alert-title">{title}</p>}
        {message && <p className="alert-message">{message}</p>}
        {code && <p className="alert-code font-mono">{code}</p>}
        {children}
      </div>
      {onDismiss && (
        <button
          onClick={() => { setVisible(false); onDismiss?.(); }}
          className="alert-dismiss"
          aria-label="Dismiss"
        >
          ×
        </button>
      )}
    </div>
  )
}

export function DNCAlert({ message, code, onDismiss }) {
  return (
    <Alert
      type="danger"
      title="Call Blocked"
      message={message}
      code={code}
      onDismiss={onDismiss}
    />
  )
}

export function InlineAlert({ type = 'info', message, className }) {
  const typeStyles = {
    info: 'bg-info-50 text-info-800 border-info-200',
    success: 'bg-success-50 text-success-800 border-success-200',
    warning: 'bg-warning-50 text-warning-800 border-warning-200',
    danger: 'bg-danger-50 text-danger-800 border-danger-200',
  }

  return (
    <div className={`p-3 rounded-lg border text-sm ${typeStyles[type]} ${className || ''}`} role="alert">
      {message}
    </div>
  )
}