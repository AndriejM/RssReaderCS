# syntax=docker/dockerfile:1

# ---------- Build stage: Node ----------
FROM node:24-alpine AS build
WORKDIR /app

# Dependencies are cached in a separate layer: it is invalidated
# only when package.json / package-lock.json change.
COPY package.json package-lock.json ./
RUN npm ci

# The API base URL is compiled into the bundle by Vite. The default keeps the
# local-stack behaviour; override it for a shared deployment:
#   docker build --build-arg VITE_API_BASE_URL=https://api.example.com ...
ARG VITE_API_BASE_URL=http://localhost:8080
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

COPY . .
RUN npm run build

# ---------- Runtime stage: nginx (unprivileged) ----------
# The image runs as a non-root user and listens on port 8080.
FROM nginx/nginx-unprivileged:alpine-slim

# SPA fallback for client-side routing + caching for hashed assets.
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080
