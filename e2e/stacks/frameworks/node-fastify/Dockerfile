FROM node:24-alpine
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev --no-audit --no-fund
COPY app.js .
# Zero-code: the register hook loads every instrumentation before the app (ESM needs --import).
CMD ["node", "--import", "@opentelemetry/auto-instrumentations-node/register", "app.js"]
