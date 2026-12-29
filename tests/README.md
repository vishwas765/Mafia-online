# Voice and host tests

Unit (no server):

    npx tsx tests/voice-unit.ts     # Opus SDP fix, host mute rules
    npx tsx tests/voice-rules.ts    # who hears whom by phase

Socket (needs the server on port 3123):

    PORT=3123 npm start
    node tests/host-voice.mjs       # host rights, view-only screen, voice relay, stale sessions, second tab, host mute

Four-phone browser stress test (needs a TEST build, Chrome and `playwright-core`):

    NEXT_PUBLIC_VOICE_TEST=1 npm run build
    VOICE_TEST_JOIN_DELAY_MS=1500 PORT=3123 npm start   # the delay lets it test Leave during Connecting
    CHROME_PATH=/path/to/chrome node tests/voice-stress.mjs

The test build exposes window.__voiceDebug, __voiceStats and __dropSocket. A normal `npm run build`
leaves them out completely (next.config.ts sets NEXT_PUBLIC_VOICE_TEST to "").
Never deploy a test build.

Talking bots (no real keys needed; a local fake of Sarvam and ElevenLabs answers):

    node tests/fake-voice-api.mjs &
    NEXT_PUBLIC_VOICE_TEST=1 npm run build
    SARVAM_API_KEY=test-sarvam ELEVENLABS_API_KEY=test-eleven SARVAM_BASE_URL=http://127.0.0.1:3999 \
      ELEVENLABS_BASE_URL=http://127.0.0.1:3999/v1 VOICE_TEST_BOT_REPLY="Okay, I am listening" PORT=3123 npm start
    node tests/bot-voice.mjs
    npx tsx tests/bot-voice-unit.ts   # stale lines, history cleared between matches, host mute (fake API still running)
