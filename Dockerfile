FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PORT=8787
ENV DREYPELLA_HOST=0.0.0.0
ENV DREYPELLA_DATA_DIR=/data
WORKDIR /app
RUN apt-get update \
    && apt-get install --no-install-recommends --yes ca-certificates curl gnupg \
    && install -d /usr/share/keyrings \
    && curl --fail --silent --show-error https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor --yes -o /usr/share/keyrings/postgresql.gpg \
    && echo "deb [signed-by=/usr/share/keyrings/postgresql.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install --no-install-recommends --yes postgresql-client-16 wireguard-tools \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home dreypella \
    && mkdir -p /data /backups \
    && chown -R dreypella:dreypella /data /backups /app
COPY --from=build --chown=dreypella:dreypella /app/node_modules ./node_modules
COPY --from=build --chown=dreypella:dreypella /app/server ./server
COPY --from=build --chown=dreypella:dreypella /app/scripts ./scripts
COPY --from=build --chown=dreypella:dreypella /app/dist ./dist
COPY --from=build --chown=dreypella:dreypella /app/package.json ./package.json
USER dreypella
EXPOSE 8787
VOLUME ["/data","/backups"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["npm","start"]
