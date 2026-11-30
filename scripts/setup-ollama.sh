#!/bin/sh
set -eu
command -v ollama >/dev/null || { echo 'Install Ollama from https://ollama.com/download first.'; exit 1; }
ollama list >/dev/null || { echo 'Start the Ollama app or run ollama serve first.'; exit 1; }
ollama pull gemma4:12b
ollama pull nomic-embed-text:latest
# Warm the model before starting reviews; cold loading counts against their 20s budget.
curl --fail --silent --show-error http://127.0.0.1:11434/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"model":"gemma4:12b","messages":[],"stream":false,"keep_alive":"10m","options":{"num_ctx":8192}}'
printf '\nOllama is ready. Start the Anix backend, then open Insights.\n'
