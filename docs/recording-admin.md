# Shivti admin recording uploads and footer credit

In the web admin, **Upload recording** takes one MP3, M4A, WAV, OGG, Opus or FLAC up to 100 MB from the device's file picker. Choose a folder in the existing Shivti recordings Drive first. On success, the returned Drive recording ID opens the existing recording editor. Keep the page open during transfer. If the transfer cannot be confirmed, check the selected folder before retrying to avoid duplicates.

**Contributors** lets the admin add, edit, or remove the names shown in the compact homepage footer. Save the list to publish the names, or save an empty list to hide the credit. No contributor names are prefilled.

## Enable Drive writing on the Shivti backend

Existing catalog reads keep their read-only service account. A service account cannot own files in My Drive, so the upload path uses a separate OAuth user authorized for the Shivti recordings folder. Leave the upload disabled until the owner explicitly configures it. Configure **only** the Shivti backend's server-side environment variables:

- `SHIVTI_UPLOAD_GOOGLE_CLIENT_ID`
- `SHIVTI_UPLOAD_GOOGLE_CLIENT_SECRET`
- `SHIVTI_UPLOAD_GOOGLE_REFRESH_TOKEN`

Use a Google OAuth client for the authorized Drive account, with offline consent and access to the recording destination. Prefer a dedicated account with minimal access. The app must be able to read the existing folder and each parent up to `RECORDINGS_FOLDER_ID`, and create a file in the chosen folder. A token using the per-file `drive.file` scope will only work for folders already granted to that OAuth app, not arbitrary folders in an existing tree. Follow [Google's OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server) and [Drive authorization scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). Do not send the credentials in chat or put them in frontend config. For uploaded audio to appear, preserve the existing folder's sharing with Shivti's read-only catalog account. ffprobe must be available (or use the existing `FFPROBE_PATH`). No public upload endpoint or sharing change is introduced.

The write path independently verifies the target's current ancestry and add-file permission, validates the audio container and streams with ffprobe, stages the file in a private bounded temporary directory, and removes the staging directory after use. The upload cap applies per request; each running backend process handles one upload at a time.
