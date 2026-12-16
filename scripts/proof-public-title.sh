#!/bin/bash
# Fixed incident only. Extract just timestamps and unescaped public titles;
# anchored native call header and final title field, not matches in code.
set -eu
rg -P -o --no-filename -r '$1'$'\t''$2' '^\{"timestamp":"(2026-12-16T12:4[0-8]:[^"]+)".{0,90}"type":"function_call".{0,160}"name":"js","namespace":"mcp__cua_repl".*?(?<!\\)\\"title\\":\\"([^\\"]*)\\"\}"' "$2" |
  bun scripts/proof-cua.ts "$1"
