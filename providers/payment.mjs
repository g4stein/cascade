// Provider state survives checkout-worker restarts.
export function paymentProvider({atomicKeys, lookup}) {
  const keys = new Map(), byOrder = new Map(), ledger = []
  return {
    process(key, order, failure = null) {
      const previous = keys.get(key)
      if (atomicKeys && previous) {
        const {charge} = previous
        if (charge.orderId !== order.id || charge.seatId !== order.seatId ||
            charge.buyerId !== order.buyerId || charge.amountMinor !== order.amountMinor) {
          return {outcome: 'key-conflict', charge: null}
        }
        return {outcome: 'reused', charge}
      }
      if (failure !== null) return {outcome: failure, charge: null}
      const charge = Object.freeze({id: `C${ledger.length + 1}`, orderId: order.id, buyerId: order.buyerId,
        seatId: order.seatId, amountMinor: order.amountMinor})
      ledger.push(charge)
      if (!byOrder.has(order.id)) byOrder.set(order.id, charge)
      if (atomicKeys) keys.set(key, {charge})
      return {outcome: 'committed', charge}
    },
    lookup(orderId) {
      return !lookup ? {outcome: 'unsupported', charge: null} :
        byOrder.has(orderId) ? {outcome: 'found', charge: byOrder.get(orderId)} :
          {outcome: 'not-found', charge: null}
    }
  }
}
