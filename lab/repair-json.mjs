// JSON transport checks shared by the proposal and repair artifact readers.
export const utf8Size = text => new TextEncoder().encode(text).length

export class RepairValidationError extends Error {
  constructor(code, path, message) {
    super(message)
    this.name = 'RepairValidationError'
    this.issue = {code, path, message}
  }
}

export function reject(code, path, message) {
  throw new RepairValidationError(code, path, message)
}

export function readRepairJson(text, maxBytes) {
  if (typeof text !== 'string') reject('type', '$', 'Expected JSON text')
  if (text.length > maxBytes || utf8Size(text) > maxBytes)
    reject('size', '$', `JSON exceeds ${maxBytes} UTF-8 bytes`)
  let result
  try { result = JSON.parse(text) } catch { reject('json', '$', 'Invalid JSON') }

  // JSON.parse accepts duplicate members. Inspect the already syntactically valid
  // input, skipping quoted content and comparing decoded member names per object.
  const containers = []
  for (let i = 0; i < text.length; i++) {
    const token = text[i]
    if (token === '{' || token === '[') {
      containers.push(token === '{' ? new Set() : null)
      if (containers.length > 32) reject('depth', '$', 'JSON nesting exceeds 32 containers')
    } else if (token === '}' || token === ']') containers.pop()
    else if (token === '"') {
      const start = i++
      while (text[i] !== '"') {
        if (text[i] === '\\') i++
        i++
      }
      const members = containers.at(-1)
      if (!members) continue
      let next = i + 1
      while (next < text.length && /\s/.test(text[next])) next++
      if (text[next] !== ':') continue
      const key = JSON.parse(text.slice(start, i + 1))
      if (members.has(key)) reject('duplicate_field', '$', 'JSON contains a duplicate object member')
      members.add(key)
    }
  }
  const finite = value => {
    if (typeof value === 'number' && !Number.isFinite(value))
      reject('number', '$', 'JSON numbers must be finite')
    if (value !== null && typeof value === 'object')
      for (const child of Object.values(value)) finite(child)
  }
  finite(result)
  return result
}
