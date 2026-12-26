FROM node:22-bookworm-slim

# Install full system ffmpeg/ffprobe (includes drawtext, cas, hqdn3d, loudnorm, libmp3lame, libx264)
# plus fallback fonts so bundled Poppins-ExtraBold/Bold always render crisply
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fonts-liberation \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package manifests and bootstrap script first for Docker layer caching
COPY package.json bun.lock* ./
COPY scripts ./scripts

RUN npm install --no-audit --no-fund

# Copy application source and bundled assets (fonts + CC0-1.0 music library)
COPY . .

# Build the production React frontend into /app/dist
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
