#!/usr/bin/env bash
# Starts the local Supabase stack with every published port on 127.0.0.1 only.
# Docker otherwise publishes on all interfaces, which would let anyone on the same network
# read sign-in codes from the local inbox or reach the database.
set -euo pipefail

cd "$(dirname "$0")/.."
network=race-results-local
if ! docker network inspect "$network" >/dev/null 2>&1; then
  docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$network" >/dev/null
fi
supabase start --network-id "$network" "$@"
