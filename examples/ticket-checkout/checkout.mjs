// Checkout business logic depends only on an injected clock, payment gateway,
// and fulfillment callbacks. One retry is allowed for an unknown outcome.
export function purchaseTicket(order, {timeoutMs, after, cancel, pay, issueReceipt, fail}, paymentKey) {
  let attempt = 0, finished = false, timer
  function finish(action) {
    if (finished) return
    finished = true
    cancel(timer)
    action()
  }
  function request() {
    attempt++
    timer = after(timeoutMs, () => {
      if (attempt < 2) request()
      else finish(() => fail('payment-unconfirmed'))
    })
    pay(paymentKey(order, attempt), ({outcome, chargeId}) => {
      if (chargeId) finish(() => issueReceipt(chargeId))
      else if (outcome === 'declined') finish(() => fail('declined'))
    })
  }
  request()
}
