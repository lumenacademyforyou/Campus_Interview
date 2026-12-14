# Production image for Campus: the API, which also serves the three built web apps (dist/web). Build it from the
# repository root:
#
#   docker build -t scored-campus .
#
# Nothing secret is built in. APP_SECRET, PUBLIC_URL, DATABASE_URL, the SMS and email keys and the OTLP endpoint and
# headers arrive at run time, and .dockerignore keeps every .env and answer key out of the build context:
#
#   docker run --env-file prod.env -p 4000:4000 -v campus-data:/data scored-campus
#
# Without DATABASE_URL it runs the embedded database in /data (one process; keep the volume and copy its nightly
# backups off the machine). With DATABASE_URL, WEB_CONCURRENCY=auto runs one worker per CPU.

# Node 22 is what CI builds and tests on (.github/workflows/ci.yml).
ARG NODE_IMAGE=node:22-bookworm-slim

# ---- build: every dependency, then the three web apps ------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

# ---- runtime: the server's TypeScript run by tsx, the built apps, and production packages only -------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json ./
COPY shared shared
COPY server server
COPY --from=build /app/dist/web dist/web
# The embedded database, uploads and backups live in /data, owned by the official image's unprivileged user.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4000

# /api/health answers while the process serves and never touches the database; /api/ready is the deploy's and the
# load balancer's check. The slim image has no curl: Node's fetch asks instead.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "--import", "tsx", "server/src/index.ts"]
