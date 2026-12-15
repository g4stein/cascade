// Scripted responses used only by the explicitly offline demonstration and tests.
export function mockProposal(diagnosticFingerprint, diagnostic, index) {
  return {schemaVersion: 1, diagnosticFingerprint,
    diagnosis: 'A timeout led to a new payment identity and duplicate charges.',
    supportingEventIds: [diagnostic.failure.findings[0].eventIds[0]],
    policy: {keyMode: 'order', timeoutMultiplier: index === 2 ? 1 : 2, recovery: index === 2 ? 'lookup' : 'retry'},
    explanation: ['Retry with a durable order identity.', 'Allow the delayed acknowledgment to arrive before retrying.',
      'Look up the original charge rather than submitting a second charge request.'][index],
    expectedBehavior: 'Predict one charge and eventual ticket confirmation.',
    assumptions: ['The provider supports atomic order keys.'], tradeoffs: ['Recovery timing depends on provider behavior.']}
}

export function mockCompletion(content, metadata = {}) {
  return Response.json({choices: [{finish_reason: 'stop', message: {content}}], ...metadata})
}

export function offlineDemoTransport(_url, {body}) {
  const {messages} = JSON.parse(body)
  const {diagnosticFingerprint, diagnostic} = JSON.parse(messages[1].content)
  const index = ['RELIABILITY', 'PERFORMANCE', 'EFFICIENCY'].findIndex(name => messages[0].content.startsWith(name))
  return mockCompletion(JSON.stringify(mockProposal(diagnosticFingerprint, diagnostic, index)))
}
