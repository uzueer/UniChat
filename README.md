

## 🎯 Objective

Deploy a real-time video chat (WebRTC) application on AWS EC2 with:

* HTTPS support
* Working camera/microphone
* Socket.io signaling
* Public domain access

---

# 🏗️ 1. Project Architecture

```
Frontend → Nginx (System)
Backend → Node.js (Docker :8000)
WebRTC → STUN + TURN
Domain → video.uzueer.in
SSL → Let’s Encrypt
```

## Current frontend

The client is a React application built with Vite. `client/src/main.jsx` mounts the page selected by the current URL; the HTML files are Vite entry shells. The React screens are the public landing page, authentication, authenticated dashboard, Community, and random video chat.

```text
client/
├── index.html, auth.html, dashboard.html, community.html, random-chat.html  # Vite mount shells
├── public/images/                                                           # Referenced static assets
└── src/
    ├── main.jsx
    ├── components/                                                          # Shared React components
    ├── pages/                                                               # Five React page components
    └── styles/                                                              # Page-scoped styles and shared motion

server/src/
├── index.ts, authRoutes.ts, community.ts, randomChat.ts
├── auth.ts, database.ts
└── models/                                                                  # Mongoose schemas
```

Run the frontend locally with:

```bash
cd client
npm install
npm run dev
```

---

# ⚙️ 2. Backend Deployment (Docker)

## Steps:

1. Created Dockerfile in `/server`
2. Used docker-compose for backend

### docker-compose.yml (final)

```yaml
version: "3.9"

services:
  server:
    build:
      context: ./server
    container_name: omegle-server
    ports:
      - "8000:8000"
```

## Commands:

```bash
docker-compose down
docker-compose up -d --build
```

---

# 🌐 3. Domain Setup (Hostinger)

* Created subdomain:

```
video.uzueer.in → EC2 Public IP
```

* Type: A record
* Name: video
* Points to: your EC2 IP

---

# 🔒 4. HTTPS Setup (Critical for Camera)

## Installed Certbot:

```bash
sudo apt update
sudo apt install certbot python3-certbot-nginx -y
```

## Generated SSL:

```bash
sudo certbot --nginx
```

* Domain: `video.uzueer.in`
* Enabled HTTP → HTTPS redirect

---

# 🧱 5. Nginx Configuration

## File:

```
/etc/nginx/sites-available/default
```

## Final Config:

```nginx
server {
    server_name video.uzueer.in;

    root /usr/share/nginx/html;
    index index.html;

    location / {
        try_files $uri /index.html;
    }

    location /socket.io/ {
        proxy_pass http://localhost:8000/socket.io/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }

    listen 443 ssl;
    ssl_certificate /etc/letsencrypt/live/video.uzueer.in/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/video.uzueer.in/privkey.pem;
}

server {
    listen 80;
    server_name video.uzueer.in;
    return 301 https://$host$request_uri;
}
```

---

# 🎨 6. Frontend Deployment (NO Docker)

## Built frontend:

```bash
cd client
npm install
npm run build
```

## Copied build to nginx:

```bash
sudo rm -rf /usr/share/nginx/html/*
sudo cp -r dist/* /usr/share/nginx/html/
```

---

# 🔁 7. Fixed Port Conflicts

## Issues faced:

* Port 80 conflict (Docker vs Nginx)
* Port 443 conflict
* Ghost nginx processes

## Fix:

```bash
sudo pkill nginx
sudo fuser -k 80/tcp
sudo fuser -k 443/tcp
sudo systemctl start nginx
```

---

# 🎥 8. WebRTC Fix (MOST IMPORTANT)

## Problem:

* Could see self video
* Could NOT see stranger video

## Cause:

* Only STUN used → fails on AWS (NAT issue)

## Solution:

Added TURN server

### Final WebRTC config:

```javascript
peer = new RTCPeerConnection({
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    {
      urls: "turn:openrelay.metered.ca:80",
      username: "openrelayproject",
      credential: "openrelayproject"
    }
  ]
});
```

---

# 📱 9. Mobile Compatibility Fix

Added to video tags:

```html
<video autoplay muted playsinline id="my-video"></video>
<video autoplay playsinline id="video"></video>
```

---

# 🔌 10. Socket.io Fix

Used nginx proxy:

```nginx
location /socket.io/ {
    proxy_pass http://localhost:8000/socket.io/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

---

# 🚀 11. Final Result

## Working Features:

✔ HTTPS enabled
✔ Camera access working
✔ Chat working
✔ Stranger video working
✔ Mobile support
✔ Domain connected

---

# 💥 Key Learnings

* WebRTC **requires HTTPS**
* STUN alone is NOT enough → need TURN
* Only ONE service per port
* Nginx should handle frontend in production
* Docker is best for backend only

---

# 🎯 Final URL

```
https://video.uzueer.in
```

---

# 🔥 Status

✅ Fully deployed
✅ Production-ready

---

# UniChat local development

The local app uses Node.js 20.19 or newer and npm 10 or newer. This
workspace was checked with Node.js 22.23.2 and npm 10.9.8. The backend
uses Mongoose 9 to connect to MongoDB Atlas using `MONGODB_URI` and the
`unichat` database.

## 1. Configure MongoDB Atlas

Create an Atlas database user and add the backend machine's public IP to
the Atlas project's IP access list. Copy `server/.env.example` to
`server/.env`, then replace the `MONGODB_URI` placeholder with the Atlas
SRV connection string. The URI must select `/unichat`, for example:

```bash
cp server/.env.example server/.env
```

Edit `server/.env` locally and keep it private. If the database password
contains reserved URI characters, URL-encode those characters.

## 2. Start the backend

```bash
cd server
npm install
npm run build
npm start
```

The backend loads `server/.env`, verifies that the connection string uses
Atlas SRV and selects the `unichat` database, then connects before
accepting HTTP or Socket.IO traffic on port 8000. If Atlas rejects the
connection, startup fails with a configuration hint and does not log the
URI. Check the connection with `curl http://localhost:8000/health`; a
healthy response includes `{"status":"ok","database":"connected"}`.

## 3. Start the frontend

In a second terminal:

```bash
cd client
npm install
npm run dev
```

Open the Vite URL shown in the terminal (normally
`http://localhost:5173`). The backend CORS defaults allow that origin and
`http://127.0.0.1:5173`.

## Backend environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | HTTP and Socket.IO port |
| `MONGODB_URI` | Required | Atlas SRV connection string selecting the `unichat` database |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated browser origins |
| `NODE_ENV` | `development` in the example | Enables local-only behavior when set to `development` |
| `JWT_SECRET` | Required, random, at least 32 characters | Signs access tokens and hashes local verification codes |
| `UNIVERSITY_EMAIL_DOMAINS` | `srmap.edu.in` in the example | Exact comma-separated domains allowed to register |
| `DEV_OTP_MODE` | `true` in the example | Shows verification code in the response only outside production |

The authentication API is available at `/auth/register`,
`/auth/verify-email`, `/auth/login`, `/auth/me`, and `/auth/logout`.
Passwords are bcrypt-hashed. Verification codes are stored as keyed hashes,
expire after 10 minutes, and allow up to five attempts. The registration
email domain must exactly match an entry in `UNIVERSITY_EMAIL_DOMAINS`.

SMTP delivery is not configured. In local development, set
`NODE_ENV=development` and `DEV_OTP_MODE=true`; the registration response
and page then show the OTP and explicitly state that no email was sent.
This mode is enabled only when both settings are explicit. Generate a
private `JWT_SECRET` locally before starting the backend:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set the resulting value in `server/.env` without sharing it. Open
`http://localhost:5173/auth.html` to register or sign in. Logout clears the
browser's token; access tokens expire after eight hours.

## Random chat (Stage 4)

After signing in, choose **Find a student** to open
`http://localhost:5173/random-chat.html`. Use two different verified
student accounts in separate browser profiles or private windows to test
matching. Allow camera and microphone access in both sessions. Browsers
only allow camera and microphone on `localhost` or a secure HTTPS site;
opening the app from another device over plain HTTP will not grant access.

Random chat reuses the existing WebRTC peer-to-peer flow and Socket.IO
signaling. Matching is held in backend memory, so run one backend process
for this local MVP. Matched sessions and text messages are stored in
MongoDB. If the backend restarts, unfinished sessions are marked ended
and users can match again. Chat supports JPG, PNG, GIF, WEBP, PDF, and TXT
attachments up to 10 MB. Files are stored under `server/uploads/` (ignored
by Git); downloads require a valid login and membership in that
conversation. Local file storage is intended for development and will not
be shared between backend instances or survive a clean deployment without
a persistent disk.

## University community feed (Stage 5)

After signing in, open `http://localhost:5173/community.html`. The feed
supports campus-wide text posts, replies, likes/unlikes, pagination, and
live Socket.IO updates. The API is protected by the same verified-account
JWT used for random chat:

- `GET /community/posts?page=1&limit=20`
- `POST /community/posts` with `{ "content": "..." }`
- `PUT` or `DELETE /community/posts/:postId/like`
- `GET /community/posts/:postId/replies?page=1&limit=20`
- `POST /community/posts/:postId/replies` with `{ "content": "..." }`

Post and reply text is plain text and rendered as text in the browser.
Public author data contains display name and optional avatar only; email
addresses are not included. Post and reply creation are rate limited per
authenticated account. Realtime events use `community:post-created`,
`community:reply-created`, and `community:reaction-updated`.

## Live Campus Rooms (Stage 6)

Open `http://localhost:5173/spaces.html` after signing in. Students can
create or join audio-only rooms, request to speak, and leave. Hosts can
approve or decline speaking requests, remove participants, or end a room.
Microphones start muted; listeners cannot transmit until the host approves
them. Room and participant records are stored in MongoDB, while Socket.IO
authenticates room operations with the signed-in account.

The first version uses peer-to-peer WebRTC mesh and limits rooms to six
participants. That cap is deliberate: each participant's browser maintains
audio connections to other speaking participants. Use this for small
conversations only; larger rooms require a media server (SFU). Browsers
need microphone permission and a secure context (`localhost` or HTTPS).
On backend restart, any previously live rooms are closed so students do
not join rooms without an active host.

The authenticated room endpoints are `GET /spaces`, `GET /spaces/:spaceId`,
and `POST /spaces` with `{ "title": "..." }`. Socket.IO room events use
the `space:` prefix for join/leave/end, speaker requests and moderation,
mute state, and WebRTC signaling. The server checks room membership and
host/speaker permissions before relaying signals or changing room roles.
