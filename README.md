# Frame Studio

Frame Studio is a single-workstation image editor and field photo review tool. Original images and version history stay available in the library.

## Run locally

Requires Node.js 22.13 or newer. Install dependencies and start the server.

```powershell
npm ci --onnxruntime-node-install=skip
npm run model
npm start
```

Open http://localhost:3000. No account or password is required. Anyone using this computer can view, change and delete workspace data.

Choose **Image library** to upload a PNG, JPEG or WebP. Select an image and enter a prompt such as `Change “SUMMER MARKET” to “AUTUMN MARKET”`. The seeded poster is available for testing. The sidebar clock icon shows versions, prompts, authors and timestamps.

## How editing works

Tesseract runs locally to detect English and Hindi text. The editor matches the requested phrase, estimates a background in that rectangle, and renders replacement text there. Pixels outside the rectangle are preserved. Ambiguous or missing text is rejected. Supported prompts include `Replace OLD with NEW`, `Change OLD to NEW`, and `Change the headline to NEW`.

This is an OCR-based prototype. Complex backgrounds, decorative fonts, curved text and low-resolution images can require more advanced inpainting and typography. It compares the original glyphs with available fonts and adjusts stroke thickness per field. Where the original upload and current text still align, the upload guides repeated edits. Long replacements may shrink to fit. Font matching is approximate. Select a detected phrase to prefill a prompt. Hinglish prompts such as "SUMMER ko WINTER kar do" also work. ChatGPT-level generative editing quality has not been established. There is no external AI API or GPU requirement for this version. Sequence training is outside this version.

## Storage and security

The SQLite database and image bytes live in DATA_DIR (default ./data). Back up this directory while the server is stopped. Legacy author names remain visible in history. New actions use Local workspace.

## History and text recognition

Admins can delete a version with no dependent edits or delete an entire image and its history. Check the name and count carefully. Deleting is permanent. The TiDB-only setup removes the image chunks, thumbnails, edit records and OCR data in one transaction. An optional external Cloudinary account would require separate asset cleanup.

The browser scans the selected file during upload using a local English/Hindi OCR worker and keeps recent results in memory. Saved server scans are checked before retrieving image bytes. Open Detected text and choose Scan for missed text for an extra local contrast pass over overlapping bands. The deeper result is cached. Check small numbers and low contrast text before editing.

## Local access

The server listens on 127.0.0.1 even in production mode. Do not expose this build publicly or forward its port. The previous Render configuration requires a private access layer and an appropriate network configuration before reuse.



## Verify

```powershell
npm test
```

Tests cover prompt matching, ambiguity rejection and pixel preservation outside the edit region.

Run node smoke.cjs with Chrome installed for an isolated upload, edit, version history and direct access test. It writes a screenshot under data/.
Photo stamps support numeric dates, 24-hour times and notes. Try "date ko 07-27-2024 kar do". The editor checks the lower left panel for small data stamps. It changes visible text only. It does not update capture metadata.
Open /#history using the sidebar clock or History button. Choose an image and a version. Compare the result to its original or direct parent. The change summary describes that one edit. Older records without structured changes display the stored prompt.


## Recolor objects

Run npm run model before starting locally. The Docker build downloads and checks the SHA-256 hashes of the MediaPipe MagicTouch task and the SegFormer clothing model. Model files stay out of Git. Check upstream licensing before commercial use.

Click Recolor object to pick a color, or type "Make the car red", "shirt ka color laal kar do" or "Change pants to #334455". Tap inside the intended part. AI select and Exclude refine the highlighted area. Match tapped color restricts it to similar connected regions and starts enabled for common garment prompts. Use Brush and Erase last for precise adjustments, then Preview color and Save version. A fresh AI selection replaces manual strokes. Review the preview before saving. Detection depends on contrast, object size and overlap.

The browser downloads the model and WebAssembly runtime on first use. Brush works without a model download. The selection map is limited to 1,600 pixels on its longest side. The server applies that selection to the original resolution and retains one preview for up to five minutes. No paid model API is required. Run node object-smoke.cjs with Chrome installed for the controlled object test.

Use label-based prompts such as "Site name to East Gate", "Note ko Site B kar do", "Time to 18:30" or "UDM to 45". For UTM, a number alone preserves the band letter. A visible stamp edit does not recompute coordinates or update metadata. The label and value must be detected separately on a readable line. Click a field to prefill the prompt. Use quoted exact replacements for unlabelled text.
Combine text fields in one version with newlines or use “Date to 26/06/2026 and Address to Jaipur and Time to 18:45:00”. Address can match Site or Location if unique. Give a new value for every change. Use a separate prompt for recoloring.

## RWHS verification prototype

Open /rwhs.html to import a ZIP, review and save activity labels, run sequence checks and train the local classifier.

A ZIP may contain a root-level manifest.csv. The file column must match the full path inside the ZIP. Use local site times in YYYY-MM-DDTHH:mm:ss format. Example

```csv
file,structure,time,stage
Block1/pre.jpg,S1,2026-06-15T08:00:00,pre
Block1/sand.jpg,S1,2026-06-16T09:30:00,remove_sand
```

Supported stages are pre, desilting, remove_sand, remove_geotextile, remove_grit, remove_boulders, cleaning, fill_boulders, fill_grit, fill_geotextile, fill_sand and post. Use other for unrelated photos. Without a manifest, enter structure IDs, times and activities in the review screen.

The classifier uses small image colour features and labelled examples. Its suggestions are approximate and apply to future imports after training. It has no established site accuracy. The duplicate check compares exact file hashes and a perceptual hash of the upper 75% of the photo against the current ZIP and saved reviews. It can miss edited images and flag different photos of similar scenes. It cannot search other websites.

Sequence checks use the stage list, site hours 07:00–18:00 and configured dates. The daily table counts distinct labelled structures per activity category. Counts remain provisional until checked against site records. Each review checks confirmed team IDs and recorded start and end times for overlapping work at different sites. A gap under 60 minutes prompts review for a confirmed team changing sites. Longer gaps may include idle time. Use the optional `team` column in manifest.csv or enter the recorded team ID during review. Keep original ZIPs independently.

For production, the existing Docker configuration includes the RWHS module. Large ZIP processing can exceed free hosting memory or request time limits. Test on representative files before relying on it.
## RWHS Sequence Planner

Open **Sequence Planner** from the RWHS verification page. Enter the date window, team count, travel time and one planned pre-service start per structure. Use **Load example inputs** for a sample. Generate the sequence, review warnings and save the plan.

Shaft cleaning comes before filter removal. The recharge test follows the final refill after at least 2 hours or an optional 24-hour wait. Test duration defaults to an editable 15 minutes. The planner uses the supplied removal, filling and cleaning ranges. Choose the lower, middle or upper estimate. Enter estimates for pre-service, desilting and post-service. Optional routes provide travel minutes between specific structures. Each team can work on one task at a time.

The planner assumes one complete work bundle per structure per day. Desilting and filter media each target 8–12 structures per active day. It warns when the range or a requested pre-service time cannot be met. Post-service must follow the last work day and may run through the deadline. Travel defaults to 60 minutes. Optional Auto travel uses a repeatable 40–60 minute estimate per route. Optionally enter `S1 | 2026-06-15 12:00 | 25.7 | 74.6` to show the straight-line distance when both endpoints have coordinates. No device location is requested.

Compare a saved plan with a saved photo review to see records with matching structure and activity labels. Planned times are estimates. Missing records and conflicting timestamps require review against original site evidence. The planner never changes image stamps or fills actual timestamps from estimates.
## Site to block mapping

Open a saved RWHS photo review. In **Site to block mapping**, select the site register CSV and enter its source reference. The CSV needs `site,block` columns. Each site must map to one block. Saving a new mapping replaces the mapping for that review and records the previous version in the review history.

**Apply to missing blocks** fills review labels for exact site-name matches. Review any conflicting labels individually, then click **Save labels**. The source reference is saved with each applied block. Photos remain unchanged. A mapping supplied by a reviewer still needs to be checked against the official register.
## Site-to-site photo audit

The local page at /site-audit.html reads the portal's Maintenance of RWHS project through its activity-wise ZIP export. On a new workstation use `python -m pip install -r requirements-audit.txt` before starting a scan. Use the portal login only in the scan form. The app passes the portal credentials to a local worker via stdin. The worker keeps session cookies in memory.

The audit requests each listed block and site separately. It uses the block and site from the portal selection and the activity and RWHS labels from the export path. The time shown is from the filename. Each run lists export failures, skipped files and images that could not be decoded. An incomplete scan does not cover every site. Review the coverage section.

Identical file groups use SHA-256. Visual candidates use full-frame and partial-frame perceptual comparisons and need visual review. A shared object or a similar background does not establish reuse. The audit does not identify people. Each pair spans two different block/site combinations. A group with several photo records may contribute several pairs. The CSV includes all pairs regardless of dashboard filters.

Scans, original files, previews, review notes and supporting attachments live under DATA_DIR/site-audit on this workstation. Keep this directory private and backed up. The report retains the original match after notes or supporting photos are added. The portal is read-only. Render and remote database deployments do not enable this local scan.

### Compare a new ZIP or a previous PDF

1. Install the current dependencies from requirements-audit.txt and restart Frame Studio. Use **Site duplicates → Check matches** for a ZIP or unlocked PDF up to 100 MB. ZIP checks allow 1,000 photos, 300 MB expanded and 25 MB per photo. For known sites, use Block / Site / Activities / Activity / filename or include a manifest. A flat ZIP without location data can still match by image.
2. Each comparison checks the incoming images against completed portal scans, saved photo reviews and earlier direct uploads. Rechecking the same direct upload excludes identical archive files. Extracted images and their source references are retained locally. Keep the original PDF separately. Page numbers are one-based. Inline images, tiny icons, flattened collages and cropped images can be missed. An exact PDF match refers to the extracted image bytes.
3. **Photo verification** also queues a comparison on completion of a ZIP review. Use **Check again** after adding a reference PDF or correcting saved labels. Scan results are snapshots. The Location filter separates same-site history, PDF pages and unverified sites. A manual decision in **Review pair** adds a note to that report. It never overwrites source images. The CSV exports all detected pairs including same-site history for archive comparisons.
4. Use **Check sequence** in Photo verification for timing checks on the selected review. The separate duplicate-only upload does not run OCR or sequence checks.

## Review a training workbook

After a local portal scan, run `python workbook_audit.py "path/to/workbook.xlsx" --refresh` for the supplied seven-tab training format. This reads the approved project photo links and saves file hashes. Run again without `--refresh` for an offline check against the saved hashes. The site register and photo archive come from the latest local scan. Use `--scan` to select another saved run.

Open the workbook report from the RWHS page or open `output/RWHS-workbook-review.html` locally. Keep the preview folder in place. Select **Original captured_at** or **Simulation** and click the record number for the comparison photo IDs and dates. The report keeps the original block and adds a reviewed block only for unique site matches. It flags conflicts for field verification. It never writes training times into photos or source data. Counts represent workbook rows. Several rows may show the same activity. Keep local reports private.

## Client review ZIP

Opening a review checks its saved records automatically. Confirm field values against the site register, then use **Check sequence** after edits. **Save & download review ZIP** includes the original archive, unchanged copies grouped by block, site, structure and cycle, an offline HTML report, CSV tables and a history of corrections. Extract the archive before opening the HTML file. If the previous-photo comparison is still running, wait for it and export again for the match CSV.

For worker overlap checks, supply a workers column in manifest.csv with verified staff IDs separated by commas in a quoted cell, or enter IDs on the photo. Use unique IDs across projects. Confirm the location and start and end times before saving. Reviews saved with these fields are compared to each other. Photo appearance is never used as an identity claim.

Run python quality_check.py after a site scan for a local consistency and retrieval benchmark. It uses known-source variants of 300 sampled previews. This does not estimate precision on independently labelled negatives.

## Developer handoff

Use Node 22.13+ and run npm ci, npm run model and npm start from the repository root. Open http://localhost:3000. The V6 browser starts with an empty catalog. To load authorized records locally, run:

    python import-v6-catalog.py "path/to/workbook.xlsx" v6-photo-catalog.json

Restart the server after import. Keep the populated catalog private and out of commits. Original previews also require the matching local data/site-audit archive. The workbook alone does not supply image files.

The separate review gallery is in edited-work-service. See its render.yaml for configuration. For local use set GALLERY_SQLITE to a private database path and set GALLERY_TOKEN and GALLERY_UPLOAD_TOKEN to distinct random values of at least 32 characters each. Run npm ci and npm start inside that directory. The standalone planning batch has its own README in vertex-planning-batch.
