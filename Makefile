# Single entry point for day-to-day work (docs/architecture.md).
#   make help
SHELL := /bin/bash
.DEFAULT_GOAL := help
SERVICES := apps/services
PORTAL   := apps/portal
FLINK    := apps/flink-jobs
SDK      := apps/sdk-browser
IT_PG    := oop-it-pg
IT_REDIS := oop-it-redis
UID_GID  := $(shell id -u):$(shell id -g)

help: ## List targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-z0-9-]+:.*## / {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

check: lint test ## Everything that runs without a cluster (lint + unit tests)

lint: ## Formatting, vet (incl. integration build tag), scripts
	@test -z "$$(cd $(SERVICES) && gofmt -l .)" || { echo "gofmt needed:"; cd $(SERVICES) && gofmt -l .; exit 1; }
	cd $(SERVICES) && go vet ./... && go vet -tags integration ./...
	@if command -v golangci-lint >/dev/null 2>&1; then $(MAKE) --no-print-directory lint-go; \
	else echo "lint: golangci-lint skipped (not installed; CI runs it: make lint-go)"; fi
	@for f in scripts/*.sh tests/*.sh; do bash -n $$f; done
	@scripts/catalog.py --check
	@echo lint ok

lint-go: ## golangci-lint on the Go services (apps/services/.golangci.yml, v2.15 as in CI)
	cd $(SERVICES) && golangci-lint run ./...

test: ## Unit tests: Go (race detector, architecture test), portal and browser SDK (Vitest, tsc), dev/ (Python), Flink (Maven in Docker)
	cd $(SERVICES) && go test -race ./...
	cd $(PORTAL) && npx vitest run
	cd $(SDK) && npx tsc --noEmit && npx vitest run
	PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s dev -p 'test_*.py'
	docker run --rm -v $(CURDIR)/$(FLINK):/src -v oop-m2:/root/.m2 -w /src maven:3.10-eclipse-temurin-21 sh -c 'mvn -q verify; s=$$?; chown -R $(UID_GID) target; exit $$s'

test-integration: ## Go integration tests against throwaway PostgreSQL and Redis containers
	@docker start $(IT_PG) >/dev/null 2>&1 || docker run -d --name $(IT_PG) -e POSTGRES_PASSWORD=it -e POSTGRES_DB=oop -p 127.0.0.1:55432:5432 postgres:18-alpine >/dev/null
	@docker start $(IT_REDIS) >/dev/null 2>&1 || docker run -d --name $(IT_REDIS) -p 127.0.0.1:56379:6379 redis:8-alpine >/dev/null
	@until docker exec $(IT_PG) pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
	cd $(SERVICES) && DATABASE_URL=postgres://postgres:it@127.0.0.1:55432/oop REDIS_ADDR=127.0.0.1:56379 go test -count=1 -tags integration ./internal/...

catalog: ## Check the module catalog and rewrite the generated pages (docs/modules/README.md, site/docs/content/modules)
	scripts/catalog.py

catalog-check: ## Fail when a catalog entry names a missing path or a generated page is stale
	scripts/catalog.py --check

dev: ## Compose environment with only what MODULES need (default all): make dev MODULES=apm,logs [STREAM=1 adds Kafka + Flink]
	STREAM=$(STREAM) scripts/dev.sh up $(MODULES)

dev-status: ## Services and modules of the make dev environment
	scripts/dev.sh status

dev-logs: ## Follow make dev logs (SERVICE=api for one)
	scripts/dev.sh logs $(SERVICE)

dev-watch: ## Rebuild and restart a Go service or the portal when its code changes
	scripts/dev.sh watch

dev-demo: ## Serve a page recorded by the browser SDK on :18090; your own clicks show up in Frontend > Sessions (needs make dev)
	scripts/dev.sh demo $(PORT)

dev-test: ## make dev end to end: every module, then a logs-only sub-stack
	tests/dev.sh

portal-smoke: ## Every portal screen in 3 Omarchy themes, phone viewport and keyboard shortcuts (needs make dev)
	cd tests && OOP_URL=$${OOP_URL:-http://localhost:18080} OOP_LOGIN=alice OOP_PASSWORD=alice-password-123 node portal-smoke.mjs $(CURDIR)/.dev/portal-smoke

stream-test: ## Stream analytics end to end on make dev STREAM=1: exact counts, crash + replay, every module
	tests/stream.sh

gaps-ui: ## Browser check of the docs/gaps.md modules on make dev (screenshots in .dev/gaps-ui)
	cd tests && OOP_URL=$${OOP_URL:-http://localhost:18080} node gaps-ui.mjs $(CURDIR)/.dev/gaps-ui

dev-down: ## Stop make dev (dev-down VOLUMES=1 also deletes its data and .dev/)
	scripts/dev.sh down $(if $(VOLUMES),--volumes)

kind: ## The community edition on a one-node kind cluster with the Helm charts of ../nochaos-helm-charts (or GHCR) [STREAM=0 without Kafka + Flink]
	scripts/kind.sh up

kind-down: ## Delete the kind cluster of make kind
	scripts/kind.sh down

up: ## The Compose stack people install (deploy/compose), with images built from this checkout [NOCHAOS_LITE=1 without Kafka + Flink]
	cd deploy/compose && ./setup.sh && STREAM=$(if $(NOCHAOS_LITE),0,1) ./build-images.sh && docker compose up -d
	@echo "nochaos is starting: open http://localhost:18080 (or NOCHAOS_APP_PORT); the page shows what is coming up."
	@echo "First sign-in: admin, password admin. You choose your own password right away."

down: ## Stop the deploy/compose stack (down VOLUMES=1 also deletes its data)
	cd deploy/compose && docker compose down $(if $(VOLUMES),--volumes)

deploy-check: ## deploy/: the tools catalog and TOOLS.md, every chart linted and rendered, the Compose stack's static checks
	python3 deploy/scripts/check.py
	deploy/scripts/check.sh
	deploy/compose/test.sh

skins: ## The kiali skin of the portal (Kiali layout, Omarchy theme colours) against make dev on :5181
	cd $(PORTAL) && OOP_URL=$${OOP_URL:-http://localhost:18080} npm run dev:kiali

dev-portal: ## Portal with hot reload on :5173 against make dev (OOP_URL, default http://localhost:18080)
	cd $(PORTAL) && npm install --no-audit --no-fund >/dev/null && OOP_URL=$${OOP_URL:-http://localhost:18080} npx vite

.PHONY: catalog catalog-check help check lint lint-go test test-integration dev dev-status dev-logs dev-watch dev-demo dev-test stream-test portal-smoke gaps-ui dev-down kind kind-down up down deploy-check skins dev-portal dev-populate

dev-populate: ## Data on every menu page for one account of make dev (ACCOUNT=apolzek PASSWORD=...; idempotent; FLOW=0 skips the flow lab)
	python3 dev/populate.py $(ACCOUNT) $(PASSWORD)
