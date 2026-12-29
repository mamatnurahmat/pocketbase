# =============================================================================
# p2s — Unified Makefile (Lokal & VM p2s)
# =============================================================================
SHELL := /bin/sh
COMPOSE := docker compose

PB_IMAGE ?= newrahmat/p2s:production
PLATFORM ?= linux/amd64

.PHONY: help up dev down restart ps logs build push release check

help:
	@echo ""
	@echo "p2s — Unified PocketBase + API + Frontend Stack"
	@echo "=========================================================="
	@echo "  make up        Jalankan prod stack (pocketbase + pocketbase-api)"
	@echo "  make dev       Jalankan dev stack  (pocketbase + api + Vite HMR :5173)"
	@echo "  make down      Stop semua container (prod + dev)"
	@echo "  make restart   Restart semua container"
	@echo "  make ps        Lihat status container"
	@echo "  make logs      Ikuti log semua service (atau S=pocketbase)"
	@echo "  make build     Build image pocketbase & pocketbase-api"
	@echo "  make push      Push image $(PB_IMAGE) ke registry"
	@echo "  make release   Build + push $(PB_IMAGE) ($(PLATFORM))"
	@echo "  make check     Validasi svelte-check + docker compose config"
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
	PLATFORM=$(PLATFORM) $(COMPOSE) build

push:
	$(COMPOSE) push pocketbase

release: build push

check:
	pnpm check
	$(COMPOSE) --profile dev config -q
	@echo "✓ svelte-check & compose.yaml valid"
