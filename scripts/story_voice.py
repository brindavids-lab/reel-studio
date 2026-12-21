"""Reads the story aloud on this computer with Kokoro (an open text-to-speech model, Apache 2.0).

Called by scripts/story-voice.mjs. Reads a JSON job from argv[1]:
  { "voice": "af_heart", "speed": 0.92, "lines": [{ "say": "Once upon a time...", "file": ".../l-01-01.wav" }] }
Writes one 24 kHz wav per line and prints "PROGRESS <done> <total>" after each.

  python story_voice.py --download    fetches the voice model once (about 350 MB) and exits
"""

import json
import sys

REPO = "hexgrad/Kokoro-82M"


def log(*parts):
    print(*parts, flush=True)


def main():
    from kokoro import KPipeline

    if "--download" in sys.argv:
        pipe = KPipeline(lang_code="a", repo_id=REPO)
        for _ in pipe("Ready.", voice="af_heart"):
            pass
        log("Voice model ready.")
        return

    import numpy as np
    import soundfile as sf

    job = json.load(open(sys.argv[1], encoding="utf-8"))
    voice = job.get("voice", "af_heart")
    pipe = KPipeline(lang_code=voice[0], repo_id=REPO)
    lines = job["lines"]
    for i, line in enumerate(lines, 1):
        chunks = [audio for _, _, audio in pipe(line["say"], voice=voice, speed=float(job.get("speed", 0.92)))]
        audio = np.concatenate([np.asarray(c) for c in chunks]) if chunks else np.zeros(2400, dtype="float32")
        sf.write(line["file"], audio, 24000)
        log(f"PROGRESS {i} {len(lines)}")


if __name__ == "__main__":
    main()
