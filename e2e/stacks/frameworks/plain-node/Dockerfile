FROM node:24-alpine
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev --no-audit --no-fund
COPY app.js .
CMD ["node", "app.js"]
