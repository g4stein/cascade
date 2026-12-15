import {performance} from 'node:perf_hooks'
import {readRepairJson, utf8Size} from '../../lab/repair-json.mjs'

const ENDPOINT = 'https://api.fireworks.ai/inference/v1/chat/completions'
export const REQUEST_BYTES = 24_576
export const RESPONSE_BYTES = 65_536
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9/_:.-]{0,199}$/u
export const usageFields = Object.freeze(['prompt_tokens', 'completion_tokens', 'total_tokens'])
const httpErrors = Object.freeze({400: 'bad_request', 401: 'unauthorized', 403: 'forbidden',
  413: 'payload_too_large', 429: 'rate_limited'})

export function providerError(code, status = null) {
  return {code, status}
}

export function httpError(status) {
  return providerError(httpErrors[status] ?? (status >= 500 ? 'provider_unavailable' : 'http_error'), status)
}

export function validModel(value) {
  return typeof value === 'string' && MODEL_ID.test(value)
}

function credential(env) {
  return env.FIREWORKS_API_KEY?.trim() || ''
}

// Detect the configured key even in decoded JSON strings; never echo it.
export function excludeCredential(value, env = process.env) {
  const key = credential(env)
  if (!key) return
  const contains = x => typeof x === 'string' ? x.includes(key) :
    x !== null && typeof x === 'object' && Object.entries(x).some(([k, v]) => contains(k) || contains(v))
  if (contains(value)) throw new Error('credential_detected')
}

export function configuration({model = 'auto', timeoutMs = 30_000, maxOutputTokens = 1024} = {}, env = process.env) {
  excludeCredential(model, env)
  if (!validModel(model)) throw new Error('invalid_model')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new Error('invalid_timeout')
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 4096)
    throw new Error('invalid_output_token_limit')
  return {model, timeoutMs, maxOutputTokens, apiKeyConfigured: /^[\x21-\x7e]+$/u.test(credential(env))}
}

const cancel = body => { void body?.cancel().catch(() => {}) }

async function boundedBody(response, signal) {
  if (Number(response.headers.get('content-length')) > RESPONSE_BYTES) {
    cancel(response.body)
    throw new Error('response_too_large')
  }
  if (!response.body) throw new Error('invalid_response')
  const reader = response.body.getReader()
  const abort = () => cancel(reader)
  signal.addEventListener('abort', abort, {once: true})
  const buffer = new Uint8Array(RESPONSE_BYTES)
  let length = 0
  try {
    signal.throwIfAborted()
    for (;;) {
      const {done, value} = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (length + value.byteLength > RESPONSE_BYTES) throw new Error('response_too_large')
      buffer.set(value, length)
      length += value.byteLength
    }
    try { return readRepairJson(new TextDecoder('utf-8', {fatal: true}).decode(buffer.subarray(0, length)), RESPONSE_BYTES) }
    catch { throw new Error('invalid_response') }
  } finally {
    signal.removeEventListener('abort', abort)
    cancel(reader)
    reader.releaseLock()
  }
}

export function reportedUsage(usage) {
  const counts = Object.fromEntries(usageFields.filter(k => Number.isSafeInteger(usage?.[k]) && usage[k] >= 0)
    .map(k => [k, usage[k]]))
  return Object.keys(counts).length ? counts : null
}

const timingFields = ['server-time-to-first-token', 'server-processing-time']
export function reportedTiming(timing) {
  const values = Object.fromEntries(timingFields.filter(k => Number.isFinite(timing?.[k]) && timing[k] >= 0)
    .map(k => [k, timing[k]]))
  return Object.keys(values).length ? values : null
}

function timingHeaders(headers) {
  return reportedTiming(Object.fromEntries(timingFields.map(k => {
    const value = headers.get(`fireworks-${k}`)
    return [k, value && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu.test(value) ? Number(value) : null]
  })))
}

// Internal server transport. The coordinator owns live opt-in and request budget.
// An injected transport never receives the environment credential.
export function createFireworksClient(config, {env = process.env, transport, captureTiming = false} = {}) {
  const test = transport !== undefined
  const key = credential(env)
  if (!test && !/^[\x21-\x7e]+$/u.test(key)) throw new Error('missing_api_key')
  if (test && typeof transport !== 'function') throw new Error('invalid_transport')
  const send = transport ?? globalThis.fetch
  const secretEnv = {FIREWORKS_API_KEY: key}
  return async (body, signal) => {
    if (utf8Size(body) > REQUEST_BYTES) return {error: providerError('request_too_large'), request: null}
    excludeCredential(body, secretEnv)
    if (signal?.aborted) return {error: providerError('cancelled'), request: null}
    const controller = new AbortController()
    let abortCode = 'cancelled', resolveAbort
    const aborted = new Promise(resolve => { resolveAbort = resolve })
    const abort = code => {
      if (controller.signal.aborted) return
      abortCode = code
      resolveAbort({error: providerError(code)})
      controller.abort()
    }
    const onCancel = () => abort('cancelled')
    signal?.addEventListener('abort', onCancel, {once: true})
    const timer = setTimeout(() => abort('timeout'), config.timeoutMs)
    const timestamp = new Date().toISOString(), start = performance.now()
    const request = {timestamp, wallClockMs: null, providerReportedModel: null, providerReportedUsage: null,
      ...(captureTiming ? {providerReportedTimingSeconds: null} : {})}
    const exchange = async () => {
      let response
      try {
        response = await send(ENDPOINT, {method: 'POST', redirect: 'error', signal: controller.signal,
          headers: {'Content-Type': 'application/json', Accept: 'application/json',
            ...(test ? {} : {Authorization: `Bearer ${key}`})}, body})
      } catch { return {error: providerError('transport_error')} }
      if (!(response instanceof Response)) return {error: providerError('invalid_response')}
      if (controller.signal.aborted) {
        cancel(response.body)
        return {error: providerError(abortCode)}
      }
      if (captureTiming) request.providerReportedTimingSeconds = timingHeaders(response.headers)
      if (!response.ok) {
        cancel(response.body)
        return {error: httpError(response.status)}
      }
      let envelope
      try { envelope = await boundedBody(response, controller.signal) }
      catch (error) {
        return {error: providerError(error.message === 'response_too_large' ? 'response_too_large' : 'invalid_response')}
      }
      if (controller.signal.aborted) return {error: providerError(abortCode)}
      const choice = envelope?.choices?.[0]
      const content = choice?.message?.content
      try { excludeCredential({model: envelope?.model, content}, secretEnv) }
      catch { return {error: providerError('credential_detected')} }
      request.providerReportedModel = validModel(envelope?.model) ? envelope.model : null
      request.providerReportedUsage = reportedUsage(envelope?.usage)
      if (!Array.isArray(envelope?.choices) || envelope.choices.length !== 1 || choice?.finish_reason !== 'stop' ||
          typeof content !== 'string' || choice.message.tool_calls?.length || choice.message.refusal)
        return {error: providerError('invalid_completion')}
      return {content}
    }
    try {
      const result = await Promise.race([exchange(), aborted])
      return {...result, request: {...request, wallClockMs: performance.now() - start}}
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onCancel)
    }
  }
}
