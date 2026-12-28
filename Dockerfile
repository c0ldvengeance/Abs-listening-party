FROM node:22-alpine
WORKDIR /app
COPY package.json server.js catchup.js ./
COPY public ./public
RUN mkdir -p /app/data && chown node:node /app/data && chmod 700 /app/data
ENV PORT=8080 CATCHUP_DATA_DIR=/app/data
EXPOSE 8080
USER node
CMD ["node", "server.js"]
