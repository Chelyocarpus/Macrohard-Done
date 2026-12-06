# Macrohard Done as a static site on nginx.
#   docker run -p 8080:80 ghcr.io/chelyocarpus/macrohard-done
# The image has no sync server built in: people enter their own under Settings > Account.

# The build runs on the machine's own architecture and only its output is copied into each target image
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# .dockerignore keeps .env files out, so no VITE_SUPABASE_* value can end up in this build
RUN npm run build

FROM nginx:1.29-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1/version.json || exit 1
