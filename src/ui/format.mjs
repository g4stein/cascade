export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]))

export const fmtMs = value => value === null || value === undefined ? '—' :
  `${new Intl.NumberFormat('en-US').format(value)} ms`

export const fmtNumber = value => value === null || value === undefined ? '—' :
  new Intl.NumberFormat('en-US').format(value)

export const fmtPercent = value => value === null || value === undefined ? '—' :
  `${Math.round(value * 100)}%`

export const shortDigest = digest => digest ? `${digest.slice(0, 12)}…${digest.slice(-6)}` : '—'

export const formatMoney = minor => `${(minor / 100).toFixed(2)} USD`

export const eventLabel = type => ({
  RunStarted: 'Run started',
  RunEnded: 'Run ended',
  OrderArrived: 'Order arrived',
  SeatReserved: 'Seat reserved',
  ReservationRejected: 'Reservation rejected',
  PaymentRequested: 'Payment requested',
  PaymentCommitted: 'Charge committed',
  PaymentReused: 'Charge reused',
  PaymentRejected: 'Payment rejected',
  ResponseDispatched: 'Response dispatched',
  ResponseReceived: 'Response received',
  ResponseLost: 'Response lost',
  Timeout: 'Client timeout',
  WorkerRestarted: 'Worker restarted',
  LookupRequested: 'Ledger lookup requested',
  LookupResult: 'Ledger lookup returned',
  LookupLost: 'Lookup lost',
  RetryExhausted: 'Retry exhausted',
  TicketIssued: 'Ticket issued',
  OrderDeclined: 'Order declined',
  ReservationReleased: 'Reservation released'
}[type] ?? type)

export const eventTone = type => {
  if (['PaymentCommitted', 'TicketIssued'].includes(type)) return 'success'
  if (['PaymentRejected', 'ResponseLost', 'Timeout', 'RetryExhausted', 'ReservationRejected', 'OrderDeclined'].includes(type)) return 'danger'
  if (['PaymentRequested', 'ResponseDispatched', 'LookupRequested', 'WorkerRestarted'].includes(type)) return 'copper'
  return 'muted'
}

export function downloadText(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], {type}))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function copyText(text) {
  await navigator.clipboard.writeText(text)
}

export function stableFilePart(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '')
}
