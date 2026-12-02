#!/usr/bin/env bash
# checkout -> RabbitMQ -> fulfillment with trace context in the message headers. See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
stack_up
docker wait "$(docker compose ps -aq consumer)" "$(docker compose ps -aq producer)" >/dev/null
docker compose logs producer consumer 2>&1 | grep -iE 'error|exception|published|consumed' | grep -v 'tw-mq order' | tail -8
check
