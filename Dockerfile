FROM node:24-alpine
WORKDIR /app
COPY package.json server.js db.js icons.js units-art.js ./
COPY public ./public
RUN mkdir -p /app/data && addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app
ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/city-war.db
EXPOSE 3000
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]
