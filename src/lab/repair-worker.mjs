import {inspectPublicCase, replayPublicSuite, verifyPublicExperiment, verifyPublicHeader} from '../../lab/repair-public.mjs'

self.onmessage = async ({data: {id, type, payload}}) => {
  const {data, suiteId, caseId, expected} = payload
  const progress = text => self.postMessage({id, progress: text})
  try {
    let result
    if (type === 'verify') result = await verifyPublicExperiment(data, progress)
    else if (type === 'suite') {
      await verifyPublicHeader(data)
      result = await replayPublicSuite(data, data.suites.find(s => s.id === suiteId))
    } else if (type === 'case') result = await inspectPublicCase(data, caseId, expected)
    else throw new Error('Unsupported repair replay request')
    self.postMessage({id, result})
  } catch (error) {
    self.postMessage({id, error: {message: error.message}})
  }
}
