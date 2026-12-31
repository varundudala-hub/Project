# Turbo Strike

## Run locally

```sh
npm ci
npm run dev
```

The development command starts the Vite app on port `5173` and the multiplayer room server on port `5174`.

## Mobile controls

Hold the device horizontally (landscape) to play; phones in portrait show a rotate prompt. In a match, use the left-side pad to steer and accelerate/reverse; the right-side buttons handle jump, boost, drift, camera, and reset. Pause is in the upper-right corner. Touch devices use a lower render resolution and skip real-time shadows and desktop post-processing to help maintain frame rate.

## Graphics

High-quality desktop rendering uses studio-style image-based lighting, procedural PBR normal and roughness maps, displaced surfaces, thousands of GPU-instanced greebles and spectators, a hazy sky with mountains and floating dust, plasma thruster exhaust, HDR bloom, camera motion blur, and a filmic color grade. Mobile keeps the scenery at lower density and skips the full-screen post-processing passes.

## Controller

Plug in or pair a controller and press any button. Right trigger drives, left trigger reverses, left stick steers and tilts in the air, A jumps (twice to dodge), B boosts, X drifts (air roll in the air), LB/RB air roll, Y toggles ball cam, Back resets, Start pauses and D-pad right skips to the next training drill. The button list appears on screen when you start driving and whenever you pause. In menus use the D-pad or stick, A to select and B to go back.

## Handling

Speed, boost, jump, dodge, air control, turning and ball values are modelled on community measurements of Rocket League and live in `src/core/tuning.ts`.

## Multiplayer

- **Local split-screen:** choose **Multiplayer → Local Split-Screen**. Player 1 uses WASD, Space, left Shift, and left Ctrl. Player 2 uses the arrow keys, Enter, right Shift, and right Ctrl.
- **Online 1v1:** one player creates a room and shares the five-character code and game URL; the other joins with that code.
- **Internet hosting (Vercel + Render):** deployment configuration is included in `vercel.json` and `render.yaml`.
  1. Import this repository into Vercel and deploy the Vite frontend.
  2. In Render, create a new Blueprint from this repository and deploy the `turbo-strike-multiplayer` web service. It listens on Render's `PORT` and exposes `/health` for health checks.
  3. Copy the Render service hostname from its dashboard. In Vercel project settings, add the environment variable `VITE_MULTIPLAYER_URL` with value `wss://<render-service-hostname>/multiplayer`, then redeploy the frontend. This URL is build-time configuration; the local default is not suitable for internet play.
  4. Share the deployed Vercel URL or the in-game invite link and room code. Both players need internet access.

  Render's free web service may spin down when idle, so the first connection after inactivity can take a little while. Use an always-on plan for consistently low-latency matches.

The local development default (`ws://<current-host>:5174/multiplayer`) is intended for local testing, not public hosting.

To run the room server separately:

```sh
npm run multiplayer
```
