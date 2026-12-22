"""Generate visibly labelled planning illustrations from local images."""
import argparse
import csv
import io
import json
import os
import random
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from google import genai
from google.genai import errors, types
import httpx
from PIL import Image, ImageDraw, ImageFont, ImageOps
from tqdm import tqdm

ROOT = Path(__file__).resolve().parent
TRANSIENT = {429, 500, 502, 503, 504}
EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
FIELDS = ["filename", "status", "attempts", "error_message"]


def load_config():
    path = ROOT / "config.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def read_prompts(path):
    if not path:
        return {}
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if not {"filename", "prompt"}.issubset(reader.fieldnames or []):
            raise ValueError("CSV requires filename,prompt columns")
        result = {}
        for row in reader:
            name = row["filename"]
            if not name or name in result:
                raise ValueError("Empty or duplicate CSV filename")
            result[name] = row["prompt"]
        return result


def labelled_png(data):
    with Image.open(io.BytesIO(data)) as source:
        image = ImageOps.exif_transpose(source).convert("RGB")
    # A permanent, separate border keeps the output clearly identified.
    font = ImageFont.load_default(size=max(16, min(48, image.width // 28)))
    label = "PLANNING SIMULATION - AI EDITED"
    box = font.getbbox(label)
    width = max(image.width, box[2] + 24)
    height = box[3] - box[1] + 24
    canvas = Image.new("RGB", (width, image.height + height), "#162540")
    canvas.paste(image, (0, 0))
    ImageDraw.Draw(canvas).text((12, image.height + 12 - box[1]), label,
                                font=font, fill="white")
    return canvas


def process(path, output, prompt, client, model):
    attempts = 0
    try:
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            payload = io.BytesIO()
            im.save(payload, format="PNG")
        instruction = (
            "Create a clearly identified planning illustration based on this image. "
            "Do not alter capture timestamps or remove existing provenance marks. "
            "Any proposed information must be visibly marked as a planning simulation. "
            "Requested planning change: " + prompt
        )
        for attempts in range(1, 5):
            try:
                response = client.models.generate_content(
                    model=model,
                    contents=[types.Part.from_bytes(data=payload.getvalue(), mime_type="image/png"), instruction],
                    config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
                )
                break
            except errors.APIError as exc:
                if exc.code not in TRANSIENT or attempts == 4:
                    raise
            except (TimeoutError, ConnectionError, httpx.TransportError):
                if attempts == 4:
                    raise
            time.sleep(min(30, 2 ** (attempts - 1)) + random.random())
        data = next((part.inline_data.data for candidate in (response.candidates or [])
                     for part in (candidate.content.parts or [] if candidate.content else [])
                     if part.inline_data and part.inline_data.mime_type.startswith("image/")), None)
        if not data:
            raise ValueError("Vertex returned no image")
        image = labelled_png(data)
        temp = output.with_suffix(".tmp")
        image.save(temp, format="PNG")
        temp.replace(output)
        return [path.name, "SUCCESS", attempts, ""]
    except Exception as exc:
        return [path.name, "FAILED", attempts, str(exc)[:1000]]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int)
    parser.add_argument("--workers", type=int, default=5)
    parser.add_argument("--prompts", type=Path)
    parser.add_argument("--dry-run", action="store_true", help="List work without calling Vertex")
    args = parser.parse_args()
    if args.workers < 1 or (args.limit is not None and args.limit < 1):
        parser.error("workers and limit must be positive")
    config = load_config()
    project = os.getenv("PROJECT_ID") or config.get("PROJECT_ID")
    prompt = os.getenv("EDIT_PROMPT") or config.get("EDIT_PROMPT")
    prompts = read_prompts(args.prompts)
    files = sorted(p for p in (ROOT / "input_images").iterdir()
                   if p.is_file() and p.suffix.lower() in EXTENSIONS)
    stems = [p.stem.casefold() for p in files]
    if len(stems) != len(set(stems)):
        parser.error("Duplicate image stems would overwrite outputs")
    if args.limit:
        files = files[:args.limit]
    out = ROOT / "output_images"
    out.mkdir(exist_ok=True)
    jobs = [(p, out / (p.stem + "_edited.png"), prompts.get(p.name) or prompt)
            for p in files if not (out / (p.stem + "_edited.png")).exists()]
    if args.dry_run:
        for p, dest, _ in jobs:
            print(p.name, "->", dest.name)
        print(f"{len(jobs)} pending")
        return 0
    if not jobs:
        print("No pending images.")
        return 0
    if not project or any(not job[2] for job in jobs):
        parser.error("Set PROJECT_ID and supply EDIT_PROMPT or CSV prompts for every image")
    client = genai.Client(vertexai=True, project=project, location="global")
    logs = ROOT / "logs"
    logs.mkdir(exist_ok=True)
    report = logs / "batch_report.csv"
    exists = report.exists() and report.stat().st_size > 0
    failed = 0
    try:
        with report.open("a", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            if not exists:
                writer.writerow(FIELDS)
            with ThreadPoolExecutor(max_workers=args.workers) as pool:
                futures = [pool.submit(process, p, dest, text, client,
                                       config.get("MODEL", "gemini-3.1-flash-image"))
                           for p, dest, text in jobs]
                for future in tqdm(as_completed(futures), total=len(futures)):
                    row = future.result()
                    writer.writerow(row)
                    f.flush()
                    failed += row[1] == "FAILED"
    finally:
        client.close()
    return int(failed > 0)


if __name__ == "__main__":
    raise SystemExit(main())
