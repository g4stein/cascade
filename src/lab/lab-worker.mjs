import {executeOperation} from './operations.mjs'

self.onmessage = async ({data}) => {
  const {id, type, payload} = data
  try {
    const result = await executeOperation(type, payload)
    self.postMessage({id, result})
  } catch (error) {
    self.postMessage({id, error: {message: error?.message ?? String(error)}})
  }
}
