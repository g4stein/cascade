import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildScenario, defaultsForScenario} from '../src/lab/scenario-builder.mjs'
import {challengeFixtures} from '../scenarios/fixtures.mjs'
import {referencePolicies} from '../policies/schema.mjs'
import {experimentIdentity, experimentFingerprint} from '../lab/evidence-file.mjs'

const cases = [
  ['999', {confirmationMs: 999}], ['1000', {confirmationMs: 1000}],
  ['1001', {confirmationMs: 1001}], ['1500', {confirmationMs: 1500}],
  ['lookup700', {lookupMs: 700}], ['timeout700', {timeoutMs: 700}],
  ['count4', {challengeCount: 4}], ['seed9123', {challengeSeed: 9123}],
  ['restart', {restart: true}], ['lost', {lost: true}]
]

function experiment(patch = {}) {
  const config = {...defaultsForScenario('last-ticket'), confirmationMs: 1001,
    timeoutMs: 1000, lookupMs: 0, challengeCount: 8, challengeSeed: 73, ...patch}
  return {engineVersion: '2.1.0', scenario: buildScenario(config), policies: referencePolicies,
    challengeSeed: config.challengeSeed,
    challenges: challengeFixtures(config.challengeSeed, config.challengeCount)}
}

test('identical canonical experiments produce identical fingerprints and filenames', async () => {
  const first = await experimentIdentity(experiment())
  const second = await experimentIdentity(experiment())
  assert.equal(first.fingerprint, second.fingerprint)
  assert.equal(first.filename, second.filename)
})

test('all ten audited behavioral cases produce distinct fingerprints and safe filenames', async () => {
  const identities = []
  for (const [, patch] of cases) identities.push(await experimentIdentity(experiment(patch)))
  assert.equal(new Set(identities.map(identity => identity.fingerprint)).size, cases.length)
  assert.equal(new Set(identities.map(identity => identity.filename)).size, cases.length)
  for (const identity of identities)
    assert.match(identity.filename, /^cascade-evidence-last-ticket-42-[a-f0-9]{12}\.json$/)
})

test('policies and materialized challenges participate in the experiment fingerprint', async () => {
  const base = experiment()
  const baseFingerprint = await experimentFingerprint(base)
  const policyFingerprint = await experimentFingerprint({...base,
    policies: [...referencePolicies, {...referencePolicies[0], id: 'fresh-copy', timeoutMultiplier: 2}]})
  const challengeFingerprint = await experimentFingerprint({...base,
    challenges: [...base.challenges.slice(0, -1), {...base.challenges.at(-1), provider: {
      ...base.challenges.at(-1).provider, ackMs: base.challenges.at(-1).provider.ackMs + 1}}]})
  assert.notEqual(policyFingerprint, baseFingerprint)
  assert.notEqual(challengeFingerprint, baseFingerprint)
})
