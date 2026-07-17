# Panthera Echo

Panthera Echo is a self-hosted voice-call extension for Operit. It combines an Android Helper app, an Operit ToolPkg, and a Relay service that keeps TTS/STT provider keys on your server.

## Contents

- `Helper/`: Android Helper source.
- `Relay/`: Node.js Relay source and Docker deployment files.
- `ToolPkg/`: Operit ToolPkg source.
- `releases/PantheraEchoHelper-debug.apk`: prebuilt Android Helper APK.
- `releases/PantheraEchoToolPkg.toolpkg`: installable ToolPkg archive.

## Prerequisites

- Android 8.0 or newer.
- Operit with ToolPkg debug/import support.
- A reachable server for Relay deployment, Docker Compose, and a domain with HTTPS recommended.
- Your own MiniMax, ElevenLabs, or compatible provider credentials.

## 1. Deploy Relay

```bash
cd Relay
cp .env.example .env
```

Set a strong `PANTHERA_ECHO_TOKEN` and the provider values you intend to use. Start the service:

```bash
docker compose up -d --build
curl http://127.0.0.1:8788/healthz
```

For public Android access, configure your domain in `Relay/Caddyfile`, then expose Relay through HTTPS. Do not publish `.env`, `runtime/`, or `data/`.

## 2. Install Android Helper

Install `releases/PantheraEchoHelper-debug.apk`. Open it once and grant notifications, microphone, and display-over-other-apps permissions.

## 3. Install ToolPkg

Import `releases/PantheraEchoToolPkg.toolpkg` into Operit, or install the `ToolPkg/` folder in debug mode. In Operit's Panthera Echo configuration directory, create `client.json` from the following template:

```json
{
  "url": "https://echo.example.com",
  "token": "your-relay-token"
}
```

Open the Panthera Echo sidebar page to choose the default Relay voice profile. Use the `panthera_call:incoming` tool from the target Operit conversation to start a call.

## Security

This repository intentionally contains no Relay URL, relay token, provider key, voice profile, chat history, device data, or diagnostic logs. Keep the following local and untracked: `.env`, `client.json`, `voice_profile.json`, `runtime/`, and `data/`.

## Build From Source

Build the Helper with Gradle:

```bash
cd Helper
./gradlew :app:assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`.

## Attribution

Author: 鸦鸦
