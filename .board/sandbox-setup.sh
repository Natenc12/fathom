#!/usr/bin/env bash
# Prepare a ticket sandbox: install the project with its test tools, as CI does.
set -euo pipefail
uv sync --quiet --extra dev
