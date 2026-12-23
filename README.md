# Turbo Strike

## Run locally

```sh
npm ci
npm run dev
```

The development command starts the Vite app on port `5173` and the multiplayer room server on port `5174`.

## Multiplayer

- **Local split-screen:** choose **Multiplayer → Local Split-Screen**. Player 1 uses WASD, Space, left Shift, and left Ctrl. Player 2 uses the arrow keys, Enter, right Shift, and right Ctrl.
- **Online 1v1:** one player creates a room and shares the five-character code; the other joins with that code. Both players must be able to reach the multiplayer server.
- **Internet hosting:** deploy the app and `multiplayer-server.js` on a reachable host. Set `VITE_MULTIPLAYER_URL` to the server's public `wss://.../multiplayer` URL before building, and configure a TLS-enabled WebSocket reverse proxy to the multiplayer server (port `5174` by default). The development relay is intended for local testing, not public production hosting.

To run the room server separately:

```sh
npm run multiplayer
```
