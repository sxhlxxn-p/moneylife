FROM node:22-bookworm-slim AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
COPY Client/package.json ./Client/
COPY Server/package.json ./Server/
COPY Engine/package.json ./Engine/
COPY Shared/package.json ./Shared/
COPY Test/package.json ./Test/
RUN npm ci --omit=dev
COPY Engine ./Engine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "Engine/server.cjs"]
