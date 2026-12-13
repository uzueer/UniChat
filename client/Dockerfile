# ---------- BUILD STAGE ----------
FROM node:22-alpine AS builder

WORKDIR /app
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

COPY client/package*.json ./
RUN npm ci

COPY client .
RUN npm run build


# ---------- PRODUCTION (NGINX) ----------
FROM nginx:alpine

# copy nginx config
COPY nginx/nginx.conf /etc/nginx/conf.d/default.conf

# copy built files
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
