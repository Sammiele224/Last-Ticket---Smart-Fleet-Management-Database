# Convenience wrapper around docker compose.
# Run `make setup` to get everything up from a clean checkout.

COMPOSE = docker compose

.PHONY: setup up down restart build logs ps clean reset-db

setup: ## Create .env (if missing) and start the whole stack
	@test -f .env || cp .env.example .env
	$(COMPOSE) up --build -d
	@echo "Frontend: http://localhost:8080  |  API docs: http://localhost:8000/docs"

up: ## Start containers (build if needed)
	$(COMPOSE) up --build -d

down: ## Stop and remove containers
	$(COMPOSE) down

restart: ## Restart all services
	$(COMPOSE) restart

build: ## Rebuild images
	$(COMPOSE) build

logs: ## Tail logs from all services
	$(COMPOSE) logs -f

ps: ## Show container status
	$(COMPOSE) ps

clean: ## Stop containers and remove volumes (DELETES database data)
	$(COMPOSE) down -v

reset-db: ## Wipe only the database volume and re-run init scripts
	$(COMPOSE) rm -sf db
	docker volume rm $$(basename $$(pwd) | tr '[:upper:]' '[:lower:]')_db_data 2>/dev/null || true
	$(COMPOSE) up -d db
