
FROM node:24-alpine

WORKDIR /app

COPY package.json server.js db.js icons.js units-art.js world-terrain.js ./

# Create the original public directory structure from root files
COPY index.html city3d.js city-world.js city-scene.js city-worker.js world-terrain.js external-world.js ui-icons.js sw.js manifest.webmanifest offline.html ./public/
COPY three.min.js city-addons.min.js basis_transcoder.js basis_transcoder.wasm meshopt_decoder.js ./public/vendor/
# City v4 assets: GLB (Meshopt), KTX2 textures, sky, layout
COPY city ./public/city
COPY icon-192.png icon-512.png icon-maskable-192.png icon-maskable-512.png apple-touch-icon.png favicon-32.png ./public/icons/
COPY icon.svg ./public/icons/icon.svg
COPY *.woff2 ./public/fonts/
COPY OFL-LICENSE.txt ./public/fonts/
COPY THREE-LICENSE.txt ./public/vendor/

RUN mkdir -p /app/data && addgroup -S app && adduser -S app -G app && chown -R app:app /app

USER app

ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/city-war.db

EXPOSE 3000

VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
