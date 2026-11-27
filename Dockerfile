FROM node:22-bookworm-slim

ARG WITH_OFFICE=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl python3 python3-venv libarchive13 tesseract-ocr-eng fonts-dejavu-core \
    && if [ "$WITH_OFFICE" = 1 ]; then apt-get install -y --no-install-recommends libreoffice-writer libreoffice-calc libreoffice-impress; fi \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY workers/requirements.txt /tmp/catbot-requirements.txt
RUN python3 -m venv /opt/catbot-worker \
    && /opt/catbot-worker/bin/pip install --no-cache-dir -r /tmp/catbot-requirements.txt
COPY package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node . .
RUN mkdir -p store sessions bin && chown node:node store sessions bin

ENV NODE_ENV=production \
    UTILITY_PYTHON=/opt/catbot-worker/bin/python \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata
USER node
EXPOSE 3000
CMD ["node", "Catbotv1.js"]
