# Landline chavruta scheduler

Call the existing Shivti hotline. While the main menu is playing, press star, enter the scheduler PIN, then press pound. This hidden shortcut keeps the regular menu and existing SignalWire routing. The owner's PIN works from any phone. The partner uses a separate PIN when calling back.

The feature defaults to off. Before enabling, obtain the partner's agreement to automated calls and retries. Use one backend process with a persistent, private writable disk directory; the storage file is replaced atomically, and is not shared across replicas. Set:

- CHAVRUTA_ENABLED=true
- CHAVRUTA_STATE_FILE: absolute file path inside the existing persistent directory
- CHAVRUTA_BASE_URL: public HTTPS origin with no trailing slash
- CHAVRUTA_FROM: existing Shivti number +12097744884; CHAVRUTA_PARTNER: partner's E.164 number
- CHAVRUTA_OWNER_PIN, CHAVRUTA_PARTNER_PIN: distinct random 6–12 digit PINs
- CHAVRUTA_TIMES: three local times, e.g. 7:30 PM,8:00 PM,8:30 PM
- SIGNALWIRE_SPACE (hostname), SIGNALWIRE_PROJECT_ID, SIGNALWIRE_API_TOKEN, SIGNALWIRE_SIGNING_KEY

Leave the existing Hotline Voice and Gather webhooks in place. Set CHAVRUTA_BASE_URL to the same public backend origin. Test against your own consenting test number before enabling the actual destination. A carrier no-answer, busy signal or detected voicemail triggers retries after 2, 5 and 5 minutes, measured from completion. A live answer without a selection is reported and not retried. If provider acceptance is ambiguous or the callback is missing, the scheduler stops instead of risking duplicate calls.

Offline validation: node src/chavruta.test.js (from backend); no live calls.
