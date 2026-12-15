#!/usr/bin/env bash
# Runs the Python SDK's tests against a real front on a fresh postgres:17.11 (ADR 0005 section 8), the way sdk/typescript/scripts/test.sh runs
# the TypeScript SDK's (the task's order: "started as scripts/green.sh starts it, cell.env's limits, a container name with your branch in it,
# removed with its volume after").
#   1. the front and the `jowgik` command are built in the pinned image (Dockerfile), as green.sh builds the workspace;
#   2. the engine's bytes writers run, so tests/test_bytes.py and test_operation.py hold the SDK equal to the engine;
#   3. a postgres:17.11 at the cell's limits and a MinIO (the head store the front resumes against) are started, named by the branch;
#   4. the front is started on three databases of that postgres, the portal's key (made by the `jowgik` command) registered;
#   5. `pytest tests live` runs the SDK's tests with the front's URL, the command's path and the portal's key file in the environment;
#   6. every container is removed with its volume, and the free disk and the unattached volumes are read and printed.
# Run from anywhere in the repository: sdk/python/scripts/test.sh [log file]
# JOWGIK_PYTEST_ARGS names what pytest runs instead of `tests live` (for one file while a lane is written).
set -euo pipefail
# JOWGIK_FRONT_TREE names the checkout whose front and command are built and run; the SDK tested is always this checkout's.
sdk_root="$(git rev-parse --show-toplevel)"
# JOWGIK_SDK_DIR names another folder holding the SDK's sources to test; the checkout's own otherwise.
sdk=${JOWGIK_SDK_DIR:-$sdk_root/sdk/python}
root=${JOWGIK_FRONT_TREE:-$(git rev-parse --show-toplevel)}; cd "$root"
branch=$(git rev-parse --abbrev-ref HEAD | tr '/' '-')
log=$(realpath -m "${1:-$sdk/test-logs/run.log}")
mkdir -p "$(dirname "$log")"
image=jowgik-engine-rust:1.99.1
. "$root/scripts/cell.env"
. "$root/scripts/build.env"
mkdir -p .cache/cargo
# GREEN_CPUS caps the build when other lanes build side by side; the whole host otherwise.
cpus=${SDK_CPUS:-${GREEN_CPUS:-$(nproc)}}
free_port() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
pgport=$(free_port); s3port=$(free_port); s3console=$(free_port); frontport=$(free_port)
pg="sdk-py-pg-$branch-$$"; minio="sdk-py-minio-$branch-$$"; front="sdk-py-front-$branch-$$"; sealer="sdk-py-sealer-$branch-$$"
mkdir -p "$root/target"
work=$(mktemp -d "$root/target/sdk-py.XXXXXX")
cleanup() {
  docker rm -f -v "$pg" "$minio" "$front" "$sealer" > /dev/null 2>&1
  rm -rf "$work"
  echo "== cleanup"
  df -h / | tail -1
  docker volume ls -f dangling=true
}
trap cleanup EXIT

echo "== build: the front and the jowgik command, in the pinned image"
# shellcheck disable=SC2086 # build_env is a list of -e flags, split on purpose
docker run --rm --network host --cpus="$cpus" -e CARGO_BUILD_JOBS="$cpus" $build_env --user "$(id -u):$(id -g)" -e HOME=/tmp -e CARGO_HOME=/cargo \
  -v "$root:/work" -v "$root/.cache/cargo:/cargo" -w /work "$image" cargo build --locked -p front -p cli

echo "== bytes: the engine writes the founding act and the kind bodies the SDK is held equal to (crates/cli/tests/bytes.rs)"
mkdir -p "$work/bytes"
# shellcheck disable=SC2086 # build_env is a list of -e flags, split on purpose
docker run --rm --network host --cpus="$cpus" -e CARGO_BUILD_JOBS="$cpus" $build_env --user "$(id -u):$(id -g)" -e HOME=/tmp -e CARGO_HOME=/cargo \
  -e JOWGIK_BYTES_DIR="/work/${work#"$root/"}/bytes" -v "$root:/work" -v "$sdk_root/crates/cli/tests/bytes.rs:/work/crates/cli/tests/bytes.rs:ro" \
  -v "$root/.cache/cargo:/cargo" -w /work "$image" cargo test --locked -p cli --test bytes 2>&1 | tail -12

echo "== bytes: the engine writes the rules and a mod's body (crates/front/tests/bytes_rules.rs)"
# shellcheck disable=SC2086 # build_env is a list of -e flags, split on purpose
docker run --rm --network host --cpus="$cpus" -e CARGO_BUILD_JOBS="$cpus" $build_env --user "$(id -u):$(id -g)" -e HOME=/tmp -e CARGO_HOME=/cargo \
  -e JOWGIK_BYTES_DIR="/work/${work#"$root/"}/bytes" -v "$root:/work" -v "$sdk_root/crates/front/tests/bytes_rules.rs:/work/crates/front/tests/bytes_rules.rs:ro" \
  -v "$root/.cache/cargo:/cargo" -w /work "$image" cargo test --locked -p front --test bytes_rules 2>&1 | tail -12

echo "== bytes: the engine writes the call of an operation kind as a signed command (crates/front/tests/bytes_call.rs)"
# shellcheck disable=SC2086 # build_env is a list of -e flags, split on purpose
docker run --rm --network host --cpus="$cpus" -e CARGO_BUILD_JOBS="$cpus" $build_env --user "$(id -u):$(id -g)" -e HOME=/tmp -e CARGO_HOME=/cargo \
  -e JOWGIK_BYTES_DIR="/work/${work#"$root/"}/bytes" -v "$root:/work" -v "$sdk_root/crates/front/tests/bytes_call.rs:/work/crates/front/tests/bytes_call.rs:ro" \
  -v "$root/.cache/cargo:/cargo" -w /work "$image" cargo test --locked -p front --test bytes_call 2>&1 | tail -12

docker run -d --name "$pg" --cpus="$cell_cpus" --memory="$cell_memory" --shm-size=512m -p "127.0.0.1:$pgport:5432" -e POSTGRES_PASSWORD=unit postgres:17.11 \
  -c shared_buffers="$cell_shared_buffers" -c max_connections="$cell_max_connections" > /dev/null
ready=no
for _ in $(seq 1 60); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -q; then ready=yes; break; fi
  sleep 1
done
[ "$ready" = yes ] || { echo "postgres not ready within 60 s"; exit 1; }
for database in sandbox live keys; do
  docker exec "$pg" psql -U postgres -q -c "CREATE DATABASE $database"
done

# The head store: a MinIO over plain HTTP (the store speaks HTTP to an http:// endpoint), its bucket made with Object Lock.
s3user=sdkminio; s3secret=sdkminio-secret; bucket=sdk-heads
docker run -d --name "$minio" --network host --cpus=2 --memory=1g -e MINIO_ROOT_USER="$s3user" -e MINIO_ROOT_PASSWORD="$s3secret" "${MINIO_IMAGE:-jowgik-minio:built}" server /data \
  --address "127.0.0.1:$s3port" --console-address "127.0.0.1:$s3console" > /dev/null
ready=no
for _ in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$s3port/minio/health/ready" > /dev/null; then ready=yes; break; fi
  sleep 1
done
[ "$ready" = yes ] || { echo "minio not ready within 60 s"; exit 1; }
curl -sf -X PUT -H "x-amz-bucket-object-lock-enabled: true" --aws-sigv4 "aws:amz:us-east-1:s3" --user "$s3user:$s3secret" \
  "http://127.0.0.1:$s3port/$bucket" > /dev/null || { echo "minio: the bucket with Object Lock was not made"; exit 1; }

# Two keys made by the jowgik command: the portal's, and one whose public half stands for the sealer's (the front only reads heads).
cli="$root/target/debug/jowgik"
publics() { python3 -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["public"])'; }
portal_public=$("$cli" keys new --out "$work/portal.json" | publics)
"$cli" keys new --out "$work/sealer.json" | publics | base64 -d > "$work/sealer.key"
# The sealer signs with the seed of that same key: the front holds the public half (HEAD_STORE_SEALER_KEY_FILE), the sealer the 32-byte seed.
python3 -c 'import base64,json,sys; sys.stdout.buffer.write(base64.b64decode(json.load(open(sys.argv[1]))["secret"]))' "$work/sealer.json" > "$work/sealer.seed"
credential="/work/${work#"$root/"}/head-store.credential"
printf 'AWS_ENDPOINT_URL=http://127.0.0.1:%s\nAWS_REGION=us-east-1\nAWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\n' \
  "$s3port" "$s3user" "$s3secret" > "$work/head-store.credential"
chmod 600 "$work/head-store.credential"

docker run -d --name "$front" --network host --user "$(id -u):$(id -g)" -v "$root:/work" \
  -e SREG_FRONT_ADDRESS="127.0.0.1:$frontport" \
  -e SREG_SANDBOX_URL="postgres://postgres:unit@127.0.0.1:$pgport/sandbox" \
  -e SREG_LIVE_URL="postgres://postgres:unit@127.0.0.1:$pgport/live" \
  -e SREG_KEYS_URL="postgres://postgres:unit@127.0.0.1:$pgport/keys" \
  -e SREG_PORTAL_KEY="$portal_public" \
  -e HEAD_STORE_BUCKET="$bucket" -e HEAD_STORE_RETENTION_DAYS=1 -e HEAD_STORE_SEALER_KEY_FILE="/work/${work#"$root/"}/sealer.key" \
  -e HEAD_STORE_CREDENTIAL_FILE="$credential" \
  "$image" /work/target/debug/sreg-front > /dev/null
ready=no
for _ in $(seq 1 90); do
  if curl -sf "http://127.0.0.1:$frontport/v1/contract" > /dev/null; then ready=yes; break; fi
  sleep 1
done
[ "$ready" = yes ] || { docker logs "$front"; echo "the front did not answer within 90 s"; exit 1; }

# The sealer: it signs each wall's heads into the head store (a product's walls are founded under the project, and a deploy completes, only
# once it has signed), as portal-mvp.sh starts it, a pass every second.
docker run -d --name "$sealer" --network host --user "$(id -u):$(id -g)" -v "$root:/work" \
  -e SREG_SANDBOX_URL="postgres://postgres:unit@127.0.0.1:$pgport/sandbox" \
  -e SREG_LIVE_URL="postgres://postgres:unit@127.0.0.1:$pgport/live" \
  -e SREG_KEYS_URL="postgres://postgres:unit@127.0.0.1:$pgport/keys" \
  -e HEAD_STORE_BUCKET="$bucket" -e HEAD_STORE_RETENTION_DAYS=1 -e HEAD_STORE_SEALER_SEED_FILE="/work/${work#"$root/"}/sealer.seed" \
  -e HEAD_STORE_CREDENTIAL_FILE="$credential" \
  -e SREG_SEALER_INTERVAL_MS=1000 \
  "$image" /work/target/debug/sreg-sealer > /dev/null
sleep 2
[ "$(docker inspect -f '{{.State.Running}}' "$sealer" 2> /dev/null)" = true ] || { docker logs "$sealer"; echo "the sealer stopped at start"; exit 1; }

echo "== test: the SDK against the front at 127.0.0.1:$frontport"
python3 -m venv "$work/venv"
# The SDK is tested from a copy in the run's folder, so the install's build folders never land in the checkout; the folder goes with the run.
# tests/test_define.py reads the TypeScript SDK's fixture beside the package, so that one folder is copied beside it.
mkdir -p "$work/sdk/typescript/test"
cp -r "$sdk" "$work/sdk/python"
cp -r "$(dirname "$sdk")/typescript/test/fixtures" "$work/sdk/typescript/test/fixtures"
"$work/venv/bin/pip" install --quiet "$work/sdk/python[dev]"
cd "$work/sdk/python"
# shellcheck disable=SC2086 # the arguments are a list of paths, split on purpose
JOWGIK_FRONT_URL="http://127.0.0.1:$frontport" JOWGIK_CLI="$cli" JOWGIK_PORTAL_KEY_FILE="$work/portal.json" JOWGIK_WORK_DIR="$work" JOWGIK_BYTES_DIR="$work/bytes" \
  "$work/venv/bin/python" -m pytest -v -p no:cacheprovider ${JOWGIK_PYTEST_ARGS:-tests live} 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
exit "$status"
