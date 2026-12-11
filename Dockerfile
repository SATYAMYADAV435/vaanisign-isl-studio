# VaaniSign — one container, Python + Go backend together.
# Go (public, $PORT) serves frontend + sign APIs and proxies /api/ml/*
# to the Python ML service (internal :8001, WLASL/ASL training).
# Built for Render free web service (Docker runtime).

# ---- Stage 1: build the Go server ----
FROM golang:1.23-alpine AS go-build
WORKDIR /src
COPY backend/go/go.mod backend/go/main.go ./backend/go/
RUN cd backend/go && CGO_ENABLED=0 go build -o /server .

# ---- Stage 2: Python runtime + Go binary + whole repo ----
FROM python:3.12-alpine
WORKDIR /app
COPY . .
COPY --from=go-build /server /app/server
RUN chmod +x /app/backend/start.sh
ENV VAANISIGN_ROOT=/app \
    PYTHON_BACKEND_URL=http://127.0.0.1:8001
# Render injects PORT; Go listens on it (default 8000 locally).
EXPOSE 8000
CMD ["/app/backend/start.sh"]
