# خادم «سيهدين» — نسخة خفيفة للمستودع.
# الكود هنا صغير، وواجهة التطبيق الكاملة (الصور والأصوات وصفحات المصحف)
# بتتنزّل وقت بناء الصورة من ملف sayahdin-web.zip العام على Google Drive
# بتاع المالك، وتتفك في public/ — فالمستودع نفسه يفضل خفيف.
FROM oven/bun:1
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl unzip ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
ARG SAYAHDIN_WEB_ZIP_URL="https://drive.usercontent.google.com/download?id=1zlg8tXKD97mCPu3XPAhYWrcDtZ6cP9mO&export=download&confirm=t"
RUN mkdir -p public \
  && curl -fL --retry 3 -o /tmp/sayahdin-web.zip "$SAYAHDIN_WEB_ZIP_URL" \
  && unzip -q /tmp/sayahdin-web.zip -d public \
  && rm -f /tmp/sayahdin-web.zip public/README-WEB.txt \
  && test -f public/index.html
ENV DATA_DIR=/var/data
RUN mkdir -p /var/data
VOLUME /var/data
EXPOSE 10000
CMD ["bun", "run", "start"]
