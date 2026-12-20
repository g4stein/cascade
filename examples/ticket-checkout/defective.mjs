import {purchaseTicket} from './checkout.mjs'

export const adapterVersion = 1
export function startCheckout(order, checkout) {
  // Mistakenly scopes idempotency to an individual request rather than an order.
  purchaseTicket(order, checkout, (order, attempt) => `ticket/${order.id}/attempt-${attempt}`)
}
