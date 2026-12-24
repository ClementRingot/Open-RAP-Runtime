#!/usr/bin/env bash
# Starts the PostgreSQL of a CI job on localhost:5432 (user and password postgres):
#
#   scripts/ci-postgres.sh 16
#
# The registries limit the anonymous pulls of the shared addresses of the runners: Docker Hub
# answers "429 Too Many Requests", ECR Public "Data limit exceeded". The `services` of a job know one
# registry only, so a job failed before its first test. Here the same official image comes from the
# first registry that gives it.
set -euo pipefail

version="${1:?the major version of PostgreSQL}"
registries=(public.ecr.aws/docker/library mirror.gcr.io/library docker.io/library)

image=""
for round in 1 2; do
  for registry in "${registries[@]}"; do
    if timeout 180 docker pull --quiet "$registry/postgres:$version"; then
      image="$registry/postgres:$version"
      break 2
    fi
    echo "::notice::postgres:$version not pulled from $registry (round $round)"
  done
  if [ "$round" = 1 ]; then sleep "${RETRY_SECONDS:-15}"; fi
done
if [ -z "$image" ]; then
  echo "::error::no registry gives postgres:$version (${registries[*]})"
  exit 1
fi

docker run --detach --name postgres --publish 5432:5432 --env POSTGRES_PASSWORD=postgres "$image" > /dev/null

# over TCP: the server that initializes the database only listens on its socket
for _ in $(seq 1 60); do
  if docker exec postgres pg_isready --quiet --host localhost --username postgres; then
    echo "PostgreSQL $version ready ($image)"
    exit 0
  fi
  sleep 1
done
echo "::error::PostgreSQL $version does not answer"
docker logs postgres
exit 1
