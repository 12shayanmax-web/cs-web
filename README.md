# CSWEB

CSWEB is a Persian-language browser portal built around the existing Three.js project in the `game` submodule. The original game source is pinned to commit `190a277555ff6a1b7112090fc0a2db3189006db8` so the game engine and its assets remain traceable and are not duplicated into this repository.

## Current features

- Device selection (desktop / mobile) followed by a graphics profile (low / medium / high).
- CSWEB main menu with separate online and offline sections.
- Offline mode launches the existing Dust II single-player experience.
- The online page is a lobby shell only. It deliberately reports that no multiplayer server is connected; real online play needs a separate authoritative game server and session/signaling service.
- Speaker volume and playback test.
- Local microphone permission / level test. It does not transmit voice to other players.
- Mobile movement stick, touch-look surface, jump and crouch controls, plus a saved movable / resizable / opacity-adjustable layout.
- Lighter UI animation on touch devices and reduced-motion support.

## Build

```bash
git clone --recurse-submodules https://github.com/12shayanmax-web/cs-web.git
cd cs-web
npm run setup:game
npm run build
```

The build is written to `dist/`. For GitHub Pages, the workflow uses `/cs-web/` as the site base path. To build for another path, set `PAGES_BASE_PATH` before running the build script.

The build script applies a small, repeatable patch to the checked-out game source so mobile mode can use touch input without requesting pointer lock. The upstream submodule itself is pinned and is not committed with local modifications.

## Implementation notes

The existing game is single-player and designed for desktop keyboard and mouse. The CSWEB portal adds a phone-friendly input layer for movement and camera look. Online matchmaking, remote player synchronization and voice transmission are not implemented until a server is available.

## Attribution

Original Three.js game source: [StarKnightt/counter-strike-in-browser](https://github.com/StarKnightt/counter-strike-in-browser), pinned at commit `190a277555ff6a1b7112090fc0a2db3189006db8`. Preserve the upstream project's license and its bundled third-party asset notices when redistributing or deploying.

CSWEB portal interface and integration by shayan_ZP.