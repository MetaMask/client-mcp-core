#!/usr/bin/env bash

set -e
set -o pipefail

yarn build

chmod +x dist/cli/mm.cjs
