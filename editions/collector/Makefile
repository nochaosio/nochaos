# Run `make help` for the list of targets.

SHELL := bash
.SHELLFLAGS := -euo pipefail -c
.DEFAULT_GOAL := help

PROFILE ?= basic
TOOLS := $(CURDIR)/.tools
GO ?= go
# internal/tools stays out of go.work so tool dependencies never reach the components.
TOOLS_GO := GOWORK=off $(GO)
GO_MODULES := $(sort $(dir $(shell find . -name go.mod -not -path './internal/tools/*' -not -path '*/_build/*')))
COMPONENTS := $(sort $(dir $(wildcard processor/*/metadata.yaml extension/*/metadata.yaml)))

DIST_DIR := distributions/otelcol-oma
DIST_VERSION := $(shell awk '/^  version:/ {print $$2; exit}' $(DIST_DIR)/manifest.yaml)
IMAGE ?= ghcr.io/nochaosio/nochaos/otelcol-oma:$(DIST_VERSION)
COMPOSE := docker compose --project-directory deploy/compose -f deploy/compose/compose.yaml

##@ Development

.PHONY: tools
tools: ## Build the pinned developer tools into .tools/
	@for t in builder mdatagen golangci-lint govulncheck multimod; do \
	  pkg=$$($(TOOLS_GO) -C internal/tools list -f '{{.ImportPath}}' tool | grep "/$$t$$"); \
	  $(TOOLS_GO) -C internal/tools build -o $(TOOLS)/$$t $$pkg; \
	done

.PHONY: generate
generate: ## Regenerate component code and docs from metadata.yaml
	@for m in $(COMPONENTS); do (cd $$m && $(TOOLS_GO) generate ./...); done

.PHONY: fmt
fmt: tools ## Format all Go code
	@for m in $(GO_MODULES); do (cd $$m && $(TOOLS)/golangci-lint fmt ./...); done

.PHONY: lint
lint: tools ## Lint every Go module
	@for m in $(GO_MODULES); do echo "lint $$m"; (cd $$m && $(TOOLS)/golangci-lint run ./...); done

.PHONY: test
test: ## Run unit tests of every Go module with the race detector
	@for m in $(GO_MODULES); do (cd $$m && $(GO) test -race -count=1 ./...); done

.PHONY: tidy
tidy: ## Run go mod tidy in every module
	@for m in $(GO_MODULES) internal/tools/; do (cd $$m && $(TOOLS_GO) mod tidy); done

.PHONY: vuln
vuln: otelcol ## Look for known vulnerabilities in every module and in the distribution
	@for m in $(GO_MODULES); do echo "govulncheck $$m"; (cd $$m && $(TOOLS)/govulncheck ./...); done
	$(TOOLS)/govulncheck -mode=binary $(DIST_DIR)/_build/otelcol-oma

.PHONY: check-versions
check-versions: tools ## Check that module, distribution and image versions agree
	$(TOOLS)/multimod verify --versioning-file $(CURDIR)/versions.yaml # not the Git root: this is editions/collector of nochaos
	scripts/check-versions.sh

.PHONY: check
check: lint test check-versions ## Everything CI runs before building

##@ Distribution

.PHONY: otelcol
otelcol: tools ## Build the collector distribution binary
	cd $(DIST_DIR) && GOWORK=off $(TOOLS)/builder --config manifest.yaml

.PHONY: image
image: ## Build the collector container image
	docker build -f $(DIST_DIR)/Dockerfile -t $(IMAGE) .

##@ Docker Compose

deploy/compose/.env:
	cp deploy/compose/.env.example $@

.PHONY: up
up: deploy/compose/.env ## Start a profile with Docker Compose (PROFILE=basic|intermediate|professional)
	COMPOSE_PROFILES=$(PROFILE) $(COMPOSE) up -d --build --wait

.PHONY: down
down: ## Stop Docker Compose and drop its volumes
	COMPOSE_PROFILES=basic,intermediate,professional $(COMPOSE) down --volumes

.PHONY: smoke
smoke: deploy/compose/.env ## Run the end-to-end checks against Docker Compose
	set -a; source deploy/compose/.env; set +a; \
	PROFILE=$(PROFILE) OTLP_ENDPOINT=127.0.0.1:$${OMA_OTLP_GRPC_PORT:-4317} \
	GRAFANA_URL=http://127.0.0.1:$${OMA_GRAFANA_PORT:-3000} GRAFANA_PASSWORD=$$GRAFANA_ADMIN_PASSWORD \
	scripts/smoke-test.sh

##@ Kubernetes (kind)

deploy/config/grafana/admin.env:
	cp deploy/config/grafana/admin.env.example $@

.PHONY: kind-up
kind-up: image deploy/config/grafana/admin.env ## Create the kind cluster and load the collector image
	kind get clusters | grep -qx nochaos || kind create cluster --config deploy/kubernetes/kind.yaml
	kind load docker-image $(IMAGE) --name nochaos

.PHONY: kind-test
kind-test: deploy/config/grafana/admin.env ## Deploy a profile to the current context and run the end-to-end checks
	PROFILE=$(PROFILE) scripts/kind-test.sh

.PHONY: kind-down
kind-down: ## Remove the kind cluster
	kind delete cluster --name nochaos

##@ Help

.PHONY: help
help: ## Show this help
	@awk 'BEGIN {FS = ":.*##"} /^[a-zA-Z_-]+:.*##/ {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2} /^##@/ {printf "\n\033[1m%s\033[0m\n", substr($$0, 5)}' $(MAKEFILE_LIST)
