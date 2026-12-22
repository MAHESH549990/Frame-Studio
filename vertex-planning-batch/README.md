# Vertex planning image batch

Generate visibly labelled AI planning illustrations. Originals remain in input_images.
Generated content may change photographic details. Review outputs before sharing.
The model is instructed to preserve capture timestamps and provenance marks.
Generated pixels may still differ, including in those areas. Review every output
against its original before sharing. Originals remain separate in input_images,
and exported images carry a conspicuous PLANNING SIMULATION label.

## Setup

Install Python 3.11+ and the Google Cloud CLI. In PowerShell, from this folder:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
gcloud config set project "<PROJECT_ID>"
gcloud services enable aiplatform.googleapis.com --project "<PROJECT_ID>"
gcloud auth application-default login
$env:PROJECT_ID = "<PROJECT_ID>"
$env:EDIT_PROMPT = "Illustrate the proposed site layout for planning review."
```

Replace <PROJECT_ID> with your Google Cloud project ID. Billing and Vertex AI
permissions are required. The API is aiplatform.googleapis.com.
Alternatively copy config.example.json to config.json and set the values there.
Environment variables override the corresponding project and prompt settings.

## Run

Place PNG, JPG, JPEG or WebP images in input_images. Each filename stem must be unique.

```powershell
.\.venv\Scripts\python.exe batch_edit.py --dry-run --limit 10
.\.venv\Scripts\python.exe batch_edit.py --limit 10
.\.venv\Scripts\python.exe batch_edit.py --workers 5
```

The first command makes no API calls. The other commands use paid Vertex requests.
For per-image instructions, supply a CSV with filename,prompt columns:

```powershell
.\.venv\Scripts\python.exe batch_edit.py --prompts prompts.csv
```

Missing CSV prompts fall back to EDIT_PROMPT. Existing *_edited.png files are
skipped on resume. Remove an output deliberately if it needs regeneration.
Results are stored in output_images and attempts appended to logs/batch_report.csv.
Start with a small batch to check quality and quota. Reduce --workers if rate
limits persist. The model is configured as gemini-3.1-flash-image; availability
depends on your project and current Vertex model lifecycle.
