ARG BASE_REGISTRY=docker.io/library
FROM ${BASE_REGISTRY}/node:24-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY apps/web apps/web
RUN npm run build

FROM ${BASE_REGISTRY}/python:3.12-slim-bookworm
WORKDIR /opt/cosmos
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 COSMOS_PACKAGED_PREVIEW=1
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 cosmos \
    && install -d -o cosmos -g cosmos /var/lib/cosmos
COPY pyproject.toml ./
RUN python -c "import tomllib; print(*tomllib.load(open('pyproject.toml','rb'))['project']['dependencies'],sep='\n')" > /tmp/requirements.txt \
    && pip install --no-cache-dir -r /tmp/requirements.txt
COPY LICENSE ./
COPY backend/cosmos_quant backend/cosmos_quant
COPY --from=web /src/apps/web/dist apps/web/dist
USER cosmos
CMD ["python","-m","uvicorn","cosmos_quant.api:app","--app-dir","backend","--host","0.0.0.0","--port","8000","--no-proxy-headers"]
