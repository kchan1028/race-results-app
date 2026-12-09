#!/usr/bin/env bash
# Starts the local Supabase stack with every published port on 127.0.0.1 only.
# Docker otherwise publishes on all interfaces, which would let anyone on the same network
# read sign-in codes from the local inbox or reach the database.
set -euo pipefail

cd "$(dirname "$0")/.."
network=race-results-local
binding='com.docker.network.bridge.host_binding_ipv4'
if ! docker network inspect "$network" >/dev/null 2>&1; then
  docker network create -o "$binding=127.0.0.1" "$network" >/dev/null
fi
if [[ $(docker network inspect -f "{{index .Options \"$binding\"}}" "$network") != 127.0.0.1 ]]; then
  echo "Docker network $network does not bind to 127.0.0.1. Remove it (docker network rm $network) and run this again." >&2
  exit 1
fi
supabase start --network-id "$network" "$@"

# A stack that was already running keeps its old bindings: check what is actually published.
if docker ps --format '{{.Names}} {{.Ports}}' | grep '^supabase_[a-z_]*_race-results-app ' | grep -qE '(0\.0\.0\.0|\[::\]):'; then
  supabase stop >/dev/null
  echo "The stack was published beyond 127.0.0.1, so it was stopped. Run this script again." >&2
  exit 1
fi
