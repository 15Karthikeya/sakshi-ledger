FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json tsconfig.server.json vite.config.ts postcss.config.js tailwind.config.js ./
COPY public ./public
COPY server ./server
COPY src ./src
COPY tests ./tests
RUN npm run build

FROM ghcr.io/astral-sh/uv:0.11.26 AS uv
FROM livekit/livekit-server:v1.13.11 AS livekit

FROM python:3.13-slim-bookworm AS voice
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /app/voice-runtime
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY voice-runtime/pyproject.toml voice-runtime/uv.lock ./
RUN uv sync --locked --no-dev --no-cache && mkdir -p /root/.cache
COPY voice-runtime/app ./app
COPY voice-runtime/config ./config
COPY contracts /app/contracts
COPY voice-runtime/VOICE_STARTER_LICENSE voice-runtime/UPSTREAM.md ./
# VAD assets are public model files; no provider credentials or inference needed.
RUN .venv/bin/python -m app.main download-files

FROM node:22-bookworm-slim AS node-runtime

FROM python:3.13-slim-bookworm AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 SAKSHI_CONTAINER=true \
    LIVEKIT_BINARY=/usr/local/bin/livekit-server \
    PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libatomic1 libstdc++6 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && groupadd --gid 1000 sakshi && useradd --uid 1000 --gid sakshi --create-home sakshi
COPY --from=livekit /livekit-server /usr/local/bin/livekit-server

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=voice /app/voice-runtime ./voice-runtime
COPY --from=voice /app/contracts ./contracts
COPY --from=voice /root/.cache /home/sakshi/.cache
COPY scripts ./scripts
RUN mkdir -p .local/livekit \
    && node --input-type=module -e "import fs from 'node:fs'; import {setupFingerprint} from './scripts/lib/config.mjs'; fs.writeFileSync('.local/voice-setup.json', JSON.stringify({fingerprint:setupFingerprint()}));" \
    && chown -R sakshi:sakshi /app/.local /home/sakshi

USER sakshi
EXPOSE 3000 7880 7881 7882/udp
CMD ["node", "scripts/backend.mjs"]
