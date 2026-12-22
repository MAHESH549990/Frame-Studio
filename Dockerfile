FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-liberation2 fonts-noto-core fontconfig ca-certificates libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --onnxruntime-node-install=skip
COPY setup-model.js ./
RUN node setup-model.js
COPY ponds.js schedule-copies.js site-zip.js review-export.js workbook-template.html site-audit.js planner.js rwhs.js storage.js server.js editor.js instructions.js typography.js clothes.js ./
COPY public ./public
COPY project-archive.js cloud-audit.js site-corrections.js sequence-audit.js ./
COPY v6-photo-browser.js v6-photo-catalog.example.json ./
COPY image-title.js inspect-text.js ./
ENV MALLOC_ARENA_MAX=2 NODE_ENV=production PORT=3000 DATA_DIR=/app/data
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["node","server.js"]

