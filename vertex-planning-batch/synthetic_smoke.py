"""One Vertex request maximum. No retries and no interactive authentication."""
import io
from pathlib import Path

import google.auth
from google import genai
from google.genai import types
from PIL import Image, ImageDraw
from batch_edit import labelled_png

root = Path(__file__).resolve().parent / "synthetic_smoke"
root.mkdir(exist_ok=True)
original = root / "original.png"
image = Image.new("RGB", (768, 512), "#f1eadb")
draw = ImageDraw.Draw(image)
draw.rectangle((100, 120, 330, 370), fill="#ce7038")
image.save(original)
try:
    credentials, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
except Exception as exc:
    print(f"AUTH BLOCKER {type(exc).__name__}: {exc}")
    raise SystemExit(1)

client = genai.Client(
    vertexai=True, project="boxwood-diagram-440709-b9", location="global",
    credentials=credentials,
    http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1), timeout=120000),
)
try:
    response = client.models.generate_content(
        model="gemini-3.1-flash-image",
        contents=[types.Part.from_bytes(data=original.read_bytes(), mime_type="image/png"),
                  "This is a synthetic geometric illustration. Add a small blue circle to the right of the orange rectangle."],
        config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
    )
    data = next((part.inline_data.data for candidate in (response.candidates or [])
                 for part in (candidate.content.parts or [] if candidate.content else [])
                 if part.inline_data and part.inline_data.mime_type.startswith("image/")), None)
    if not data:
        raise ValueError("Vertex returned no image")
    output = labelled_png(data)
    output.save(root / "planning_edited.png")
    print("SUCCESS: gemini-3.1-flash-image; PLANNING SIMULATION label rendered in border.")
except Exception as exc:
    print(f"BLOCKER {type(exc).__name__}: {exc}")
    raise SystemExit(1)
finally:
    client.close()
