#!/usr/bin/env bash
# Support bot -> openai SDK (GenAI spans) -> fake OpenAI server; checked in the llm module. See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
stack_up
docker wait "$(docker compose ps -aq app)" >/dev/null
docker compose logs app 2>&1 | grep -iE 'error|Traceback|calls done' | tail -5
check
