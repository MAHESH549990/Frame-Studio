# Frame Studio

A single-dashboard text editor for stored images. Admins upload originals and create viewer or editor accounts. Admins and editors select a stored image, enter a text replacement prompt, and save a new version. Originals remain available in the sidebar history.

## Run locally

Requires Node.js 22.13 or newer. Install dependencies and start the server.

```powershell
npm ci --onnxruntime-node-install=skip
npm run model
npm start
```

Open http://localhost:3000. Development login is **admin** with password **studio-admin-123**. Set `ADMIN_PASSWORD` before first start to use a different password. The initial account is stored in the database and subsequent environment changes do not reset it.

Choose **Image library** to upload a PNG, JPEG or WebP as an admin. Select an image and enter a prompt such as `Change “SUMMER MARKET” to “AUTUMN MARKET”`. The seeded poster is available for testing. The sidebar clock icon shows versions, prompts, authors and timestamps. The users icon lets admins create viewer or editor accounts.

## How editing works

Tesseract runs locally to detect English and Hindi text. The editor matches the requested phrase, estimates a background in that rectangle, and renders replacement text there. Pixels outside the rectangle are preserved. Ambiguous or missing text is rejected. Supported prompts include `Replace OLD with NEW`, `Change OLD to NEW`, and `Change the headline to NEW`.

This is an OCR-based prototype. Complex backgrounds, decorative fonts, curved text and low-resolution images can require more advanced inpainting and typography. It compares the original glyphs with available fonts and adjusts stroke thickness per field. Where the original upload and current text still align, the upload guides repeated edits. Long replacements may shrink to fit. Font matching is approximate. Select a detected phrase to prefill a prompt. Hinglish prompts such as "SUMMER ko WINTER kar do" also work. ChatGPT-level generative editing quality has not been established. There is no external AI API or GPU requirement for this version. Sequence training is outside this version.

## Storage and security

The SQLite database and image bytes live in `DATA_DIR` (default `./data`). Back up the directory while the server is stopped, or use SQLite's backup mechanism. Passwords are salted and hashed with scrypt. Sessions use HTTP-only, SameSite cookies and expire after eight hours. Production mode requires HTTPS and secure cookies. Use a strong admin password and keep the database private. All authenticated users share this workspace. Viewers can browse and download only. Editors may submit replacements. Each new edit stores the previous and new text, timestamp, prompt and parent version. The library opens the latest version. Production starts empty. Development listens on loopback only.

## History and text recognition

Admins can delete a version with no dependent edits or delete an entire image and its history. Check the name and count carefully. Deleting is permanent. The TiDB-only setup removes the image chunks, thumbnails, edit records and OCR data in one transaction. An optional external Cloudinary account would require separate asset cleanup.

The browser scans the selected file during upload using a local English/Hindi OCR worker and keeps recent results in memory. Saved server scans are checked before retrieving image bytes. Open Detected text and choose Scan for missed text for an extra local contrast pass over overlapping bands. The deeper result is cached. Check small numbers and low contrast text before editing.

## Production deployment

Use the Dockerfile with Render Free in Singapore. Set DB_HOST, DB_USER and DB_PASSWORD from a dedicated TiDB Starter MySQL instance (port 4000, TLS, test database). For optional external storage, set CLOUDINARY_URL from the Cloudinary console. The app uses authenticated images under frame-studio/ and stores thumbnails, OCR, accounts and version history in TiDB. Without CLOUDINARY_URL new PNG files are stored in chunks in TiDB, counting against the free storage allowance. Existing versions retain their storage location. Render runs garment detection at 256x256 to reduce memory use. Set ADMIN_PASSWORD to a strong random value before first boot. The username defaults to admin. Changing the environment after initial setup does not reset the password. Keep secrets out of Git. Local data is not migrated.

Free compute sleeps when idle. Large photos and clothing inference can exceed free memory. Monitor Cloudinary bandwidth and storage. Test a small upload and edit before bulk use. When running locally without cloud variables, SQLite remains the default.

## Verify

```powershell
npm test
```

Tests cover prompt matching, ambiguity rejection and pixel preservation outside the edit region.

Run node smoke.cjs with Chrome installed for an isolated upload, edit, version history and role enforcement test. It writes a screenshot under data/.
Photo stamps support numeric dates, 24-hour times and notes. Try "date ko 07-27-2024 kar do". The editor checks the lower left panel for small data stamps. It changes visible text only. It does not update capture metadata.
Open /#history using the sidebar clock or History button. Choose an image and a version. Compare the result to its original or direct parent. The change summary describes that one edit. Older records without structured changes display the stored prompt.


## Recolor objects

Run npm run model before starting locally. The Docker build downloads and checks the SHA-256 hashes of the MediaPipe MagicTouch task and the SegFormer clothing model. Model files stay out of Git. Check upstream licensing before commercial use.

Click Recolor object to pick a color, or type "Make the car red", "shirt ka color laal kar do" or "Change pants to #334455". Tap inside the intended part. AI select and Exclude refine the highlighted area. Match tapped color restricts it to similar connected regions and starts enabled for common garment prompts. Use Brush and Erase last for precise adjustments, then Preview color and Save version. A fresh AI selection replaces manual strokes. Review the preview before saving. Detection depends on contrast, object size and overlap.

The browser downloads the model and WebAssembly runtime on first use. Brush works without a model download. The selection map is limited to 1,600 pixels on its longest side. The server applies that selection to the original resolution and retains one preview for up to five minutes. No paid model API is required. Run node object-smoke.cjs with Chrome installed for the controlled object test.

Use label-based prompts such as "Site name to East Gate", "Note ko Site B kar do", "Time to 18:30" or "UDM to 45". For UTM, a number alone preserves the band letter. A visible stamp edit does not recompute coordinates or update metadata. The label and value must be detected separately on a readable line. Click a field to prefill the prompt. Use quoted exact replacements for unlabelled text.
Combine text fields in one version with newlines or use “Date to 26/06/2026 and Address to Jaipur and Time to 18:45:00”. Address can match Site or Location if unique. Give a new value for every change. Use a separate prompt for recoloring.
