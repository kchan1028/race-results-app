#!/usr/bin/env bash
# Starts the local Supabase stack with every published port on 127.0.0.1 only.
# Docker otherwise publishes on all interfaces, which would let anyone on the same network
# read sign-in codes from the local inbox or reach the database.
# Usage: scripts/local-stack-start.sh            start (or confirm) the stack
#        scripts/local-stack-start.sh --check    only confirm the running stack is loopback-only
set -euo pipefail

cd "$(dirname "$0")/.."

# Every host address any project container publishes must be exactly 127.0.0.1.
# Docker's 127.0.0.1 is this machine's only when Docker runs here (a local socket, not a remote context).
# Rather than reproduce Docker's precedence rules, every candidate must be a local socket:
# DOCKER_HOST and DOCKER_CONTEXT when set (their precedence differs between Docker versions),
# and the context Docker would use.
local_docker() {
  local endpoint
  for endpoint in ${DOCKER_HOST:+"$DOCKER_HOST"} \
      ${DOCKER_CONTEXT:+"$(docker context inspect "$DOCKER_CONTEXT" -f '{{.Endpoints.docker.Host}}' 2>/dev/null)"} \
      "$(docker context inspect -f '{{.Endpoints.docker.Host}}' 2>/dev/null)"; do
    if [[ $endpoint != unix://* ]]; then
      echo "Docker is not running on this machine (${endpoint:-unknown endpoint})." >&2
      return 1
    fi
  done
  # On a Linux host, Engine before 28.0 let hosts on the same network route to ports published
  # to 127.0.0.1 (its firewall rules). Docker Desktop on macOS publishes through its VM's proxy.
  [[ $(uname -s) == Linux ]] || return 0
  local version
  version=$(docker version -f '{{.Server.Version}}' 2>/dev/null)
  if [[ ! $version =~ ^([0-9]+)\. ]] || (( BASH_REMATCH[1] < 28 )); then
    echo "Docker Engine ${version:-unknown} is too old: 28.0 or later keeps 127.0.0.1 ports private. Update Docker." >&2
    return 1
  fi
}

loopback_only() {
  local containers addresses
  local_docker || return 1
  containers=$(docker ps -q --filter 'label=com.supabase.cli.project=race-results-app') || return 1
  [[ -n $containers ]] || { echo "The local stack isn't running." >&2; return 1; }
  # shellcheck disable=SC2086
  addresses=$(docker inspect -f '{{range $port, $bindings := .NetworkSettings.Ports}}{{range $bindings}}{{.HostIp}}{{"\n"}}{{end}}{{end}}' $containers) || return 1
  addresses=$(printf '%s\n' "$addresses" | grep -v '^$' || true)
  # The API gateway must be this stack's and must publish something, or the API port may belong to someone else.
  if [[ -z $addresses ]] || [[ -z $(docker port supabase_kong_race-results-app 8000/tcp 2>/dev/null) ]]; then
    echo "The local stack's API isn't running." >&2
    return 1
  fi
  if printf '%s\n' "$addresses" | grep -qv '^127\.0\.0\.1$'; then
    echo "The local stack publishes ports beyond 127.0.0.1." >&2
    return 1
  fi
}

if [[ ${1-} == --check ]]; then
  loopback_only
  exit
fi

# Nothing is created, started or stopped unless Docker runs on this machine.
local_docker || exit 1

network=race-results-local
binding='com.docker.network.bridge.host_binding_ipv4'
if ! docker network inspect "$network" >/dev/null 2>&1; then
  docker network create -o "$binding=127.0.0.1" "$network" >/dev/null
fi
if [[ $(docker network inspect -f "{{index .Options \"$binding\"}}" "$network") != 127.0.0.1 ]]; then
  echo "Docker network $network does not bind to 127.0.0.1. Remove it (docker network rm $network) and run this again." >&2
  exit 1
fi
started=0
# No extra arguments: nothing may override the loopback network or the project.
supabase start --network-id "$network" || started=$?

# A stack that was already running keeps its old bindings, and a failed start can leave
# containers up: check what is actually published either way.
# After a successful start the check always runs, so it cannot be skipped.
if { (( started == 0 )) || docker ps -q --filter 'label=com.supabase.cli.project=race-results-app' | grep -q .; } \
    && ! loopback_only; then
  supabase stop >/dev/null
  echo "The stack was stopped. Run this script again." >&2
  exit 1
fi
exit "$started"
