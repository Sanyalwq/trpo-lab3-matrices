# PokéArena API — образ для деплоя (ЛР5)
FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Внутри контейнера сервер слушает 3000; платформа может переопределить PORT.
ENV PORT=3000
EXPOSE 3000

# При старте применяем идемпотентные SQL-скрипты (schema.sql + seed.sql) и запускаем API.
CMD ["sh", "-c", "npm run db:deploy && npm start"]
