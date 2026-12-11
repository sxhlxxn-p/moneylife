FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY Client/package.json ./Client/
COPY Server/package.json ./Server/
COPY Engine/package.json ./Engine/
COPY Shared/package.json ./Shared/
COPY Test/package.json ./Test/
RUN npm ci --omit=dev
COPY Client ./Client
COPY Engine/src ./Engine/src
COPY Shared/life-events.json ./Shared/life-events.json
COPY scripts/build-client.cjs ./scripts/build-client.cjs
RUN node scripts/build-client.cjs /web

FROM nginxinc/nginx-unprivileged:1.28-alpine AS eks-web
ENV API_UPSTREAM=api:8000 NGINX_RESOLVER=127.0.0.11
COPY --from=build /web /usr/share/nginx/html
COPY Client/nginx.eks.conf.template /etc/nginx/templates/default.conf.template
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]

FROM nginx:1.28-alpine AS https-proxy
COPY --from=build /web /usr/share/nginx/html
COPY Client/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 443
