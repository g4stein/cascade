import {purchaseTicket} from './checkout.mjs'

export const adapterVersion = 1
export function startCheckout(order, checkout) {
  purchaseTicket(order, checkout, order => `ticket/${order.id}`)
}
