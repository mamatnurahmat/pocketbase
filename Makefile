# =============================================================================
# p2s — Unified Makefile (Lokal & VM p2s)
# =============================================================================
SHELL := /bin/sh
COMPOSE := docker compose

PB_IMAGE  ?= newrahmat/p2s:production
API_IMAGE ?= newrahmat/p2s-api:production
PLATFORM  ?= linux/amd64
SERVICES  ?= pocketbase pocketbase-api

.PHONY: help up dev down restart ps logs build push release release-app release-api check

help:
	@echo ""
	@echo "p2s — Unified PocketBase + API + Frontend Stack"
	@echo "=========================================================="
	@echo "  make up           Jalankan prod stack (pocketbase + pocketbase-api)"
	@echo "  make dev          Jalankan dev stack  (pocketbase + api + Vite HMR :5173)"
	@echo "  make down         Stop semua container (prod + dev)"
	@echo "  make restart      Restart semua container (atau S=<service>)"
	@echo "  make ps           Lihat status container"
	@echo "  make logs         Ikuti log semua service (atau S=pocketbase)"
	@echo "  make build        Build $(PB_IMAGE) & $(API_IMAGE) ($(PLATFORM))"
	@echo "  make push         Push $(PB_IMAGE) & $(API_IMAGE) ke Docker Hub"
	@echo "  make release      Build + push $(PB_IMAGE) & $(API_IMAGE) ($(PLATFORM))"
	@echo "  make release-app  Build + push $(PB_IMAGE) saja"
	@echo "  make release-api  Build + push $(API_IMAGE) saja"
	@echo "  make check        Validasi svelte-check + docker compose config"
	@echo ""

up:
	$(COMPOSE) up -d --build

dev:
	$(COMPOSE) --profile dev up --build

down:
	$(COMPOSE) --profile dev down

restart:
	$(COMPOSE) restart $(S)

ps:
	$(COMPOSE) --profile dev ps

logs:
	$(COMPOSE) --profile dev logs -f --tail=100 $(S)

build:
	PB_IMAGE=$(PB_IMAGE) API_IMAGE=$(API_IMAGE) PLATFORM=$(PLATFORM) $(COMPOSE) build $(or $(S),$(SERVICES))

push:
	PB_IMAGE=$(PB_IMAGE) API_IMAGE=$(API_IMAGE) $(COMPOSE) push $(or $(S),$(SERVICES))

release: build push
	@echo "✓ Released $(PB_IMAGE) & $(API_IMAGE) ($(PLATFORM))"

release-app:
	$(MAKE) release S=pocketbase

release-api:
	$(MAKE) release S=pocketbase-api

check:
	pnpm check
	$(COMPOSE) --profile dev config -q
	@echo "✓ svelte-check & compose.yaml valid"
