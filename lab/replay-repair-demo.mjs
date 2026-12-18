import {readFile} from 'node:fs/promises'
import {verifyPublicExperiment} from './repair-public.mjs'

try {
  const path = process.argv[2] ?? new URL('../src/data/repair-demo.json', import.meta.url)
  const data = JSON.parse(await readFile(path, 'utf8'))
  const suites = await verifyPublicExperiment(data, progress => console.log(progress))
  const {paired} = suites.find(s => s.id === 'unseen')
  console.log(JSON.stringify({verified: true, publicFingerprint: data.fingerprint,
    unseen: [paired.original, paired.revised].map(({behavior, qualified, metrics}) =>
      ({behavior, qualified, ...metrics})), newInferenceRequests: 0}, null, 2))
} catch (error) {
  console.error(`Not verified: ${error.message}`)
  process.exitCode = 1
}
