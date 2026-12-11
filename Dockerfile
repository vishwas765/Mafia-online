# Runs anywhere that hosts a container with WebSockets: Railway, Fly.io, Koyeb, a VPS.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV PORT=3000
EXPOSE 3000
CMD ["npm", "start"]
