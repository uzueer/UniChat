# UniChat

UniChat is a Google-authenticated student communication app built as a local-first full-stack project. Each verified Google email domain gets an isolated Community feed with small audio Spaces, alongside one-to-one random video chat. The frontend is React and Vite; the backend is Express, Socket.IO, and Mongoose; application data uses MongoDB Atlas.

## Architecture

```text
Browser (React + Vite, localhost:5173)
  ├── REST API ───────────────┐
  ├── Socket.IO client ──────┤
  └── WebRTC media peers     │
                             ▼
                   Express + Socket.IO
                     (localhost:8000)
                       ├── Mongoose ─── MongoDB Atlas
                       ├── local upload directory
                       └── in-memory random-match queue
```

```text
client/
├── *.html                 Vite entry shells
├── public/images/         static images
└── src/
    ├── main.jsx           React Router and lazy page routes
    ├── components/        shared React components
    ├── pages/             Landing, auth, dashboard, random chat, Community, Spaces
    └── styles/            page styles and shared motion rules

server/src/
├── index.ts               Express, Socket.IO, startup and shutdown
├── auth.ts                application JWT helpers and auth middleware
├── authRoutes.ts           Google token verification and account routes
├── database.ts            Atlas connection and health state
├── randomChat.ts          match queue, chat, WebRTC signaling and attachments
├── community.ts           Community API and live feed events
├── spaces.ts              audio-room API and Socket.IO controls
├── presence.ts            authenticated online-student presence
└── models/                Mongoose schemas
```

## Run locally

Requirements: Node.js 20.19+ and npm 10+. Configure Atlas first: create a database user, allow the development machine's IP in the Atlas network access list, and use a connection URI selecting the `unichat` database.

1. Copy `server/.env.example` to `server/.env` and set a private Atlas URI, a random JWT secret, and your Google OAuth Web client ID. Copy `client/.env.example` to `client/.env.local` and set the same Google Web client ID as `VITE_GOOGLE_CLIENT_ID`. Keep both local files out of Git.
2. Start the backend:

   ```bash
   cd server
   npm install
   npm run build
   npm start
   ```

3. In a second terminal, start the frontend:

   ```bash
   cd client
   npm install
   npm run dev
   ```

Open the Vite URL (normally `http://localhost:5173`) and choose **Continue with Google**. Create a Google OAuth 2.0 Web application client in Google Cloud Console and add the local frontend origin (`http://localhost:5173`) and deployed origin to its authorized JavaScript origins. The frontend sends Google's ID token to the backend; the backend verifies its signature, issuer, audience and expiry, and requires Google's verified-email claim before creating or signing in an account. UniChat then issues its own eight-hour JWT. New users automatically join the community for their exact email domain. The backend loads `server/.env`, validates the Atlas URI/database name, connects before listening, and serves the health endpoint at `http://localhost:8000/health`.

To confirm Atlas connectivity, the health endpoint should return HTTP 200 and `{"status":"ok","database":"connected"}`. If port 8000 is already occupied by an older server process, stop that process from its owning terminal and restart the backend. A stale process may not contain the current API routes.

## Run the deployment containers

Docker and Docker Compose are required. Create `server/.env` from `server/.env.example` and set the Atlas URI, JWT secret and Google OAuth client ID. Set `VITE_GOOGLE_CLIENT_ID` in the client build environment to the same public client ID. The server image receives backend values at runtime; Docker excludes local environment files from both build contexts. Uploaded images and chat attachments are stored in the named `server_uploads` volume.

```bash
docker compose up --build -d
```

Open `http://localhost:8080`. The Nginx frontend serves the React app and proxies `/auth`, `/chat`, `/community`, `/spaces`, `/health`, and `/socket.io` to the backend. Check `http://localhost:8080/health`; a healthy response includes `{"status":"ok","database":"connected"}`. For deployment behind a public domain, terminate HTTPS at the hosting platform or an external reverse proxy and configure `CORS_ORIGINS` in `server/.env` for the public frontend origin.

```bash
docker compose down
```

`docker compose down` preserves uploaded files in the named volume. Use `docker compose down -v` only when intentionally deleting stored uploads.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | Backend HTTP and Socket.IO port; defaults to `8000`. |
| `MONGODB_URI` | Yes | Atlas `mongodb+srv` URI with `/unichat` as the database path. |
| `CORS_ORIGINS` | No | Comma-separated frontend origins; defaults to localhost ports 5173. |
| `JWT_SECRET` | Yes | Private random secret of at least 32 characters. |
| `GOOGLE_CLIENT_ID` | Yes | Google OAuth Web application client ID used by the backend to verify ID tokens. |
| `VITE_GOOGLE_CLIENT_ID` | Yes | Same Google OAuth Web client ID, exposed to the frontend for Google Identity Services. It is an identifier, not a client secret. |
| `NODE_ENV` | No | Set to `production` for production deployments. |

Generate a JWT secret on your machine with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Do not paste it into chat or commit it. UniChat uses Google Identity Services; no Google client secret is needed for this ID-token flow.

## MongoDB collections

Mongoose creates these collections from the model names:

| Collection | Contents |
| --- | --- |
| `users` | Google identity ID, display name, private email, verified state, email domain, community membership and optional avatar. |
| `domaincommunities` | Automatically created community with a unique record for each verified email domain. |
| `randomchatsessions` | Two participants, status, start/end times and end reason. |
| `chatmessages` | Text messages and references to shared attachments. |
| `attachments` | Safe generated storage key, original name, MIME type, size and session/uploader references; file bytes stay on disk. |
| `communityposts` | Post text, author, domain community, like IDs and reply count. |
| `communityreplies` | Reply text, post and author references. |
| `spaces` | Room title, host, status and participant count. |
| `spaceparticipants` | Room membership, role, mute state, socket and speak-request state. |

## HTTP API reference

All routes below require `Authorization: Bearer <access-token>` unless marked public. Access tokens expire after eight hours.

| Method and route | Purpose |
| --- | --- |
| `GET /health` (public) | API and database connectivity. Returns 503 when MongoDB is disconnected. |
| `POST /auth/google` (public) | Verify `{ "credential": "<Google ID token>" }`, create or find the Google account, assign a new user to its domain community, and return UniChat's JWT. |
| `GET /auth/me` | Current public profile; email is omitted. |
| `POST /auth/logout` | Acknowledge logout; the client removes its local token. |
| `GET /chat/sessions/:sessionId/messages` | Load up to 100 messages for a session participant. |
| `POST /chat/sessions/:sessionId/attachments` | Share one supported file, up to 10 MB, in an active chat. |
| `GET /chat/attachments/:attachmentId` | Download an attachment after session membership validation. |
| `GET /community/posts?page=&limit=` | Paginated feed for the authenticated user's verified email domain. |
| `POST /community/posts` | Create a text post. |
| `PUT /community/posts/:postId/like` | Like a post. |
| `DELETE /community/posts/:postId/like` | Remove your like. |
| `GET /community/posts/:postId/replies?page=&limit=` | Paginated replies. |
| `POST /community/posts/:postId/replies` | Add a reply. |
| `GET /spaces` | List live rooms. |
| `GET /spaces/:spaceId` | Read a live room and participant snapshot. |
| `POST /spaces` | Create a room with `{ "title": "..." }`. |

Posts allow up to 1,200 characters; replies up to 800; chat messages up to 2,000. Feed/reply page sizes are capped at 30. Attachments accept JPG, PNG, GIF, WEBP, PDF and TXT; uploaded MIME, extension and file signature are checked. Downloads are private and require session membership.

## Socket.IO events

Socket.IO connections authenticate with `auth: { token }` using the same JWT as the HTTP API.

| Feature | Client emits | Server emits |
| --- | --- | --- |
| Presence | No client control events | `presence:online`, `presence:error` |
| Random chat | `match:join`, `match:leave`, `match:next`, `chat:message`, `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate` | `match:status`, `match:found`, `match:peer-left`, `match:cancelled`, `match:error`, `chat:message-received`, `chat:error`, `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate` |
| Community | No client control events; HTTP writes are broadcast | `community:post-created`, `community:reply-created`, `community:reaction-updated` |
| Spaces | `space:join`, `space:leave`, `space:end`, `space:speaker-request`, `space:speaker-approve`, `space:speaker-reject`, `space:participant-remove`, `space:mute-state`, `space:signal` | `space:state`, `space:participant-joined`, `space:participant-left`, `space:participant-updated`, `space:speaker-request`, `space:speaker-approved`, `space:speaker-rejected`, `space:mute-state`, `space:removed`, `space:ended`, `space:signal`, `space:error` |

The backend validates identity and permissions from the authenticated socket, not from client-supplied roles or user IDs. Matching/presence is in process memory, so run one backend instance for the local MVP. Unfinished random sessions and live Spaces are ended at backend startup.

## Previous local acceptance results

The current built backend was exercised on port 8001 to leave an already-running older process on port 8000 undisturbed. A local integration smoke used temporary development accounts and then removed the generated users, sessions, messages, uploads, posts, replies, and Spaces. Passed checks:

- API/database health and all six Vite page routes.
- Anonymous access rejection for protected feed and Spaces routes.
- The earlier email OTP checks apply to the retired authentication flow and do not validate the current Google sign-in integration.
- Online student presence updates when authenticated sockets connect/disconnect; payloads contain public profile fields only.
- Two-user random matching, signaling relay, text message persistence/history, file upload/download, and denial of an unrelated student's file download.
- Live Community post delivery, pagination, reply creation, like and unlike.
- Spaces host/listener join, speaker request/approval, mute state, host removal and room ending.
- Random chat next-student and peer-disconnect behavior.

The repository has build scripts but no dedicated `test` script. Both production builds were run: `npm --prefix server run build` and `npm --prefix client run build`.

### Manual browser acceptance checklist

Use two separate browser profiles with different verified accounts. Check actual media and presentation in a browser after allowing the local origin in the Codex browser settings:

- [ ] Landing page navigation, Google sign-in, and returning-account behavior.
- [ ] Random chat camera/microphone permission, two-way video/audio, mute/camera controls, next and leave.
- [ ] Image preview and file download in the chat UI.
- [ ] Community and Spaces layout at desktop and mobile viewport sizes.
- [ ] Spaces remote audio playback between separate browsers (the server smoke verifies signaling/state, not microphone media).
- [ ] Reconnect, permission-denied and disconnected UI states.

## Known limits

- This is a local-first project; no deployment was performed as part of the development stages.
- Random matching and presence use process memory. Multiple backend instances need shared coordination before they can safely serve matching.
- Chat files are stored under `server/uploads/`. They are local development storage and need a persistent disk or object-storage adapter for deployment.
- Random chat and Spaces use peer-to-peer WebRTC and the demo TURN credentials included in the client source. TURN availability and the shared relay are not production-grade; use private managed TURN credentials before public deployment.
- If Random Chat cannot open the camera, it now tries microphone-only and keeps text matching available when media access fails. Two-way video still requires a usable camera on each participating device.
- Spaces use audio-only mesh and are capped at six participants. This is for small conversations, not large events; a larger room needs an SFU, which is outside this local MVP.
- Direct messages and notifications are not implemented.
