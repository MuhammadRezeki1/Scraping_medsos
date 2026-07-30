FROM node:24-alpine

WORKDIR /app
COPY package.json ./
RUN npm pkg delete devDependencies \
    && npm install --omit=dev
COPY src ./src

ENV ENGINE_HOST=0.0.0.0 \
    PORT=8601

EXPOSE 8601
CMD ["node", "src/main.js"]
