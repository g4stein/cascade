export function inventory(seats) {
  const owners = new Map(seats.map(seat => [seat, null]))
  return {
    reserve(seat, order) {
      if (owners.get(seat) !== null) return false
      owners.set(seat, order)
      return true
    },
    release(seat, order) {
      if (owners.get(seat) !== order) throw new Error('Reservation owner mismatch')
      owners.set(seat, null)
    }
  }
}
