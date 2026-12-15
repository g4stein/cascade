#!/usr/bin/env bash
# Run inside your own GitHub Codespace. Never commit sign-in codes.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
export NEXUS_KEY_STORAGE=file
if [[ "${CODESPACES:-}" != true ]]; then echo 'Open a GitHub Codespace first.'; exit 1; fi
command -v codex >/dev/null || npm install -g @openai/codex
if ! command -v nexus >/dev/null; then
  curl -fsSL https://nexus.fireworks.ai/install.sh | bash
fi
echo 'Sign in with your buildathon Nexus account. Paste the one-time code only in this terminal.'
nexus login --browser --no-open --paste-code
codex login status || codex login --device-auth
nexus codex on --model auto
nexus codex status
echo 'Check that Nexus Auto is selected. Read the proposed task before sending it.'
codex 'Read AGENTS.md and README.md. Implement a deterministic worker-restart scenario in engine.mjs where a retry loses its attempt ID but retains its order ID. Prove fresh keys duplicate a charge and stable order keys reuse the original. Add regression tests, update replay and UI, run node --test test.mjs and explain the actual results. Keep credentials and sign-in data out of the repo.'
