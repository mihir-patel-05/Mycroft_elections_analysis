# The 2028 forecasting models (specs/022-forecast-models): one run, then it stops. Not a server.
#
#   docker build -t whitehall-models models
#   docker run --rm -e MODELS_DATABASE_URL -e MODELS_POLLS_DATABASE_URL -e MODELS_WRITER_DATABASE_URL \
#     -e RESULTS_PROVIDER_ENABLED_IDS whitehall-models run
#
# Built from models/ alone, so the image doesn't have the past-results files in CODE/public/. Here they come from the
# database (MODELS_DATABASE_URL, common/database.py). The JSON Schemas and the small input tables are in the image.
#
# Images are pinned by digest: the same commit always builds on the same base. Dependabot proposes newer ones.
FROM ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f AS uv

FROM python:3.13-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS builder
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /app
# The image's own Python, and compiled files, so nothing is written when the container starts.
ENV UV_PYTHON_DOWNLOADS=never UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
# The packages first: they change less often than the code.
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked --no-dev --no-install-project
COPY . .
# The package stays in /app, beside the contracts/ and data/ folders it reads.
RUN uv sync --locked --no-dev

FROM python:3.13-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS runner
WORKDIR /app
COPY --from=builder /app ./
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1
# A run doesn't need root. It writes only to out/, and only when no bucket is set.
RUN useradd --system --no-create-home models && mkdir -p out && chown models out
USER models
ENTRYPOINT ["whitehall-forecast"]
