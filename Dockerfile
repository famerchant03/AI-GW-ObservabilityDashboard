FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package-lock.json server/
COPY web/package.json web/package-lock.json web/
RUN npm ci --prefix server && npm ci --prefix web
COPY server server
COPY web web
RUN npm run build --prefix web

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /app/server server
COPY --from=build /app/web/dist web/dist
WORKDIR /app/server
EXPOSE 8080
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]
