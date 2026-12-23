# Turbo Strike

## Run locally

```sh
npm ci
npm run dev
```

The development command starts the Vite app on port `5173` and the multiplayer room server on port `5174`.

## Multiplayer

- **Local split-screen:** choose **Multiplayer → Local Split-Screen**. Player 1 uses WASD, Space, left Shift, and left Ctrl. Player 2 uses the arrow keys, Enter, right Shift, and right Ctrl.
- **Online 1v1:** one player creates a room and shares the five-character code and game URL; the other joins with that code.
- **Internet hosting:** the game and its WebSocket server must be deployed to publicly reachable hosts; running them on a local computer only supports players who can reach that network.
  1. Build and host the frontend over HTTPS.
  2. Run `multiplayer-server.js` on a public Node.js host. It listens on the host's `PORT` environment variable, or `MULTIPLAYER_PORT` / `5174` when `PORT` is not set. `GET /health` returns `200` for host health checks.
  3. Configure a TLS-enabled WebSocket proxy for `/multiplayer` to the Node server, then set `VITE_MULTIPLAYER_URL` to its public `wss://<host>/multiplayer` address when building the frontend.
  4. Share the public game URL and room code with the other player. Both players need an internet connection to the deployed game and server.

The local development default (`ws://<current-host>:5174/multiplayer`) is intended for local testing, not public hosting.

To run the room server separately:

```sh
npm run multiplayer
```
