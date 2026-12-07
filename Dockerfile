# syntax=docker/dockerfile:1
#
# Pustaka compiler service (`@pustaka/service`) — a stateless Bun HTTP server
# exposing GET /v1/health and POST /v1/compile.
#
# The build context MUST be the monorepo root, because the service imports the
# workspace packages `@pustaka/compiler` and `@shoklan/pustaka-contracts`:
#
#   docker build -t pustaka-service .
#   docker run --rm -e PUSTAKA_SERVICE_TOKEN=test -e PORT=10000 -p 10000:10000 pustaka-service
#
# Bun version is pinned to the version used by this repo (see `bun --version`
# and bun.lock / bunfig.toml: exact installs, hoisted linker).

FROM oven/bun:1.4.5-slim

# Run as the non-root `bun` user (uid/gid 1000) that ships with the base image.
# The base image's default user is root, so it is set explicitly below.
ENV HOST=0.0.0.0

WORKDIR /app

# WORKDIR creates /app as root; hand the directory itself to `bun` so the
# non-root install below can write /app/node_modules. Copying the tree with
# `--chown` (instead of a later `chown -R`) avoids an extra full-tree layer.
RUN chown bun:bun /app

# Copy the repository as the non-root user so no later `chown -R` is needed.
COPY --chown=bun:bun . .

USER bun

# The service executes TypeScript directly through Bun's `--conditions=pustaka-source`
# resolution (workspace packages resolve to their `src/`, so `packages/contracts/dist`
# is never needed). Every runtime import of the compiler and the contracts lives in
# `dependencies` — verified by running the server from a `--production` install:
#   @mdx-js/mdx, effect, remark-gfm, remark-math, unist-util-visit, mdast-util-to-string,
#   typescript, zod, plus the workspace packages themselves.
# No devDependency (vitest, @types/node) is required at runtime, so the production
# install keeps the image small.
RUN bun install --frozen-lockfile --production \
    && rm -rf /home/bun/.bun/install/cache

# PORT is intentionally NOT set here: Render and Railway inject it and the
# service reads it at startup (Render's default is 10000). HOST is set above so
# the server binds 0.0.0.0 instead of its loopback-only default.
EXPOSE 10000

CMD ["bun", "--conditions=pustaka-source", "apps/service/src/server.ts"]
