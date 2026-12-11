# syntax=docker/dockerfile:1
# ---- build stage: compile CDS models for production (HANA/XSUAA profile) ----
FROM node:25-slim AS build
WORKDIR /build
COPY package.json package-lock.json .cdsrc.json ./
# build stage needs no native addons (HANA profile), so skip install scripts
RUN npm ci --ignore-scripts
COPY db ./db
COPY srv ./srv
RUN npx cds build --production

# ---- runtime stage: only production dependencies, non-root ----
FROM node:25-slim
LABEL org.opencontainers.image.source="https://github.com/algebrainx/cap-secure-starter" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.description="Hardened SAP CAP starter (unofficial community template)"
ENV NODE_ENV=production PORT=4004
WORKDIR /app
COPY --from=build /build/gen/srv/ ./
RUN npm ci --omit=dev && npm cache clean --force
USER node
EXPOSE 4004
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4004)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "node_modules/@sap/cds/bin/serve.js"]
