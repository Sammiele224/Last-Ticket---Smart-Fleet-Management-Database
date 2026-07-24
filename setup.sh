#!/usr/bin/env bash
#
# One-command setup for the Smart Fleet Management stack.
# Creates the .env file if missing, then builds and starts all containers.
#
# Usage:  ./setup.sh
#
set -euo pipefail

cd "$(dirname "$0")"

echo "==> Checking prerequisites..."
if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: Docker is not installed. Install Docker Desktop: https://docs.docker.com/get-docker/"
  exit 1
fi

# Support both "docker compose" (v2) and legacy "docker-compose".
if docker compose version >/dev/null 2>&1; then
  COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE="docker-compose"
else
  echo "ERROR: Docker Compose is not available. Update Docker Desktop or install the compose plugin."
  exit 1
fi

if [ ! -f .env ]; then
  echo "==> Creating .env from .env.example"
  cp .env.example .env
else
  echo "==> .env already exists, keeping it"
fi

echo "==> Building and starting containers (this may take a few minutes the first time)..."
$COMPOSE up --build -d

echo ""
echo "All set! 🎉"
echo "  Frontend dashboard : http://localhost:$(grep '^FRONTEND_PORT=' .env | cut -d= -f2)"
echo "  Backend API + docs : http://localhost:$(grep '^BACKEND_PORT=' .env | cut -d= -f2)/docs"
echo "  MySQL              : localhost:$(grep '^DB_PORT=' .env | cut -d= -f2)"
echo ""
echo "View logs:  $COMPOSE logs -f"
echo "Stop:       $COMPOSE down"
