# Site container: serves the built site.
#
# Built with:
#   docker compose -p ironfellowship --env-file .env build site
# where the env file supplies the gateway URL/anon key the browser uses.
# No game system is baked in: one image serves every ruleset. The site
# name and theme come from the served site config at runtime, so
# renaming needs no rebuild.

FROM node:24-bookworm-slim AS build
WORKDIR /app

ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_CHAT_IMAGE_MAX_MB=10

COPY package.json package-lock.json ./
# The root postinstall (scripts/cleanup-dicebox-assets.cjs) runs as part of
# `npm ci`, so the script must exist before installing. Copying only this
# keeps the layer cache for dependencies intact.
COPY scripts/ ./scripts/
RUN npm ci --no-audit --no-fund

COPY . ./
# No env file from the build context may bake a game system (or any
# other local setting) into the client: the image's config comes only
# from the build args above.
RUN rm -f ./.env ./.env.production
ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL}
ENV VITE_SUPABASE_ANON_KEY=${VITE_SUPABASE_ANON_KEY}
ENV VITE_CHAT_IMAGE_MAX_MB=${VITE_CHAT_IMAGE_MAX_MB}
RUN npm run build
# Record the baked client cap for the start-time agreement check: the site
# entrypoint compares this against the runtime CHAT_IMAGE_MAX_MB (which the
# bucket follows) and fails the start when they disagree.
RUN echo -n "${VITE_CHAT_IMAGE_MAX_MB:-10}" > ./dist/chat-image-max-mb.txt

FROM nginx:1.27-alpine
COPY supabase/site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
# Fail the container start when the built client's cap disagrees with the
# deployment setting the bucket follows (ticket #118).
COPY supabase/site/check-image-cap.sh /check-image-cap.sh
RUN chmod +x /check-image-cap.sh
ENTRYPOINT ["/check-image-cap.sh"]
CMD ["nginx", "-g", "daemon off;"]
