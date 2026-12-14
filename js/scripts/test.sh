#!/usr/bin/env bash
# Runs the TypeScript SDK's tests against a real front on a fresh postgres:17.11 (ADR 0005 section 8; the task's order: "started as
# scripts/green.sh starts it, cell.env's limits, a container name with your branch in it, removed with its volume after").
#   1. the front and the `jowgik` command are built in the pinned image (Dockerfile), as green.sh builds the workspace;
#   2. the stack is started by scripts/box/stack.sh, the one script that starts it for this and for scripts/box/portal-mvp.sh: a
#      postgres:17.11 at the cell's limits, a MinIO (the head store), the front and the sealer, named by the branch;
#   3. the front has the portal's key (made by the `jowgik` command) registered, and the sealer founds a product's walls under its project;
#   4. `npm test` runs the SDK's tests with the front's URL, the command's path and the portal's key file in the environment;
#   5. every container is removed with its volume, and the free disk and the unattached volumes are read and printed.
# Run from anywhere in the repository: sdk/typescript/scripts/test.sh [log file]
set -euo pipefail
# JOWGIK_FRONT_TREE names the checkout whose front and command are built and run (the lane the SDK is written against); the SDK
# tested is always this checkout's.
sdk_root="$(git rev-parse --show-toplevel)"
# JOWGIK_SDK_DIR names another folder holding the SDK's sources to test (a copy whose tests a ruling has not yet updated); the checkout's own otherwise.
sdk=${JOWGIK_SDK_DIR:-$sdk_root/sdk/typescript}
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
# The one script that starts the stack (Postgres, MinIO, the front, the sealer), shared with scripts/box/portal-mvp.sh.
. "$root/scripts/box/stack.sh"
mkdir -p "$root/target"
work=$(mktemp -d "$root/target/sdk-ts.XXXXXX")
cleanup() {
  stack_down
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
# The test file is the SDK checkout's own, laid over the front's tree for this run; the engine's tests are not changed.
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

echo "== bytes: the engine writes the developer's secrets and their places (crates/front/tests/secret_bytes.rs)"
# shellcheck disable=SC2086 # build_env is a list of -e flags, split on purpose
docker run --rm --network host --cpus="$cpus" -e CARGO_BUILD_JOBS="$cpus" $build_env --user "$(id -u):$(id -g)" -e HOME=/tmp -e CARGO_HOME=/cargo \
  -e JOWGIK_BYTES_DIR="/work/${work#"$root/"}/bytes" -v "$root:/work" -v "$sdk_root/crates/front/tests/secret_bytes.rs:/work/crates/front/tests/secret_bytes.rs:ro" \
  -v "$root/.cache/cargo:/cargo" -w /work "$image" cargo test --locked -p front --test secret_bytes 2>&1 | tail -12

echo "== bytes: the engine writes the call of an operation kind as a signed command (crates/front/tests/bytes_call.rs)"
# shellcheck disable=SC2086 # build_env is a list of -e flags, split on purpose
docker run --rm --network host --cpus="$cpus" -e CARGO_BUILD_JOBS="$cpus" $build_env --user "$(id -u):$(id -g)" -e HOME=/tmp -e CARGO_HOME=/cargo \
  -e JOWGIK_BYTES_DIR="/work/${work#"$root/"}/bytes" -v "$root:/work" -v "$sdk_root/crates/front/tests/bytes_call.rs:/work/crates/front/tests/bytes_call.rs:ro" \
  -v "$root/.cache/cargo:/cargo" -w /work "$image" cargo test --locked -p front --test bytes_call 2>&1 | tail -12

# The portal's key, made by the jowgik command; its public half is the front's portal key. The sealer's key is made by the stack.
cli="$root/target/debug/jowgik"
publics() { node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0,"utf8")).public)'; }
portal_public=$("$cli" keys new --out "$work/portal.json" | publics)

echo "== stack: Postgres, MinIO, the front and the sealer (scripts/box/stack.sh)"
STACK_ROOT=$root; STACK_NAME="sdk-ts-$branch"; STACK_PORTAL_PUBLIC=$portal_public; RUST_IMAGE=$image
stack_up

echo "== test: the SDK against the front at $STACK_FRONT_URL"
cd "$sdk"
npm ci --silent
JOWGIK_FRONT_URL="$STACK_FRONT_URL" JOWGIK_CLI="$cli" JOWGIK_PORTAL_KEY_FILE="$work/portal.json" JOWGIK_WORK_DIR="$work" JOWGIK_BYTES_DIR="$work/bytes" npm run "${JOWGIK_NPM_TEST:-test}" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
exit "$status"
