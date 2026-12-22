"""Draws the scenes of a story movie on this computer with an IP-Adapter face model and one of two engines:

  sdxl   Stable Diffusion XL with SDXL-Lightning. Best pictures. For NVIDIA cards, Apple chips and modern CPUs.
  light  DreamShaper 8 (Stable Diffusion 1.5) with LCM-LoRA. About 4 times less work per picture and half the
         memory. Chosen by itself on Intel Macs, where SDXL is far too slow.

Called by scripts/story-images.mjs. Reads a JSON job from argv[1]:
  { "dir": "...", "photo": "...", "scenes": [{ "id": 1, "prompt": "...", "hero": true }], "variants": 1,
    "seed": 1, "width": 1344, "height": 768, "quality": "fast", "faceScale": 0.6, "negative": "...", "model": "auto" }
Writes <dir>/face.png and <dir>/images/scene-XX-a.png (b, c for extra variants).
Prints "PROGRESS <done> <total> <file>" after each image so the caller can update the page.

  python story_images.py --download [--model sdxl|light]   fetches the models once and exits
  python story_images.py --check                           prints the GPU, the engine and the memory plan
The STORY_MODEL environment variable (sdxl or light) overrides the automatic choice.
"""

import json
import os
import sys

BASE_MODEL = os.environ.get("STORY_BASE_MODEL", "stabilityai/stable-diffusion-xl-base-1.0")
VAE_MODEL = "madebyollin/sdxl-vae-fp16-fix"
ADAPTER_REPO = "h94/IP-Adapter"
ADAPTER_WEIGHTS = "ip-adapter-plus-face_sdxl_vit-h.safetensors"
LIGHTNING_REPO = "ByteDance/SDXL-Lightning"
LIGHTNING_WEIGHTS = "sdxl_lightning_8step_lora.safetensors"
LIGHT_MODEL = os.environ.get("STORY_LIGHT_MODEL", "Lykon/dreamshaper-8")
LIGHT_ADAPTER_WEIGHTS = "ip-adapter-plus-face_sd15.safetensors"
LCM_REPO = "latent-consistency/lcm-lora-sdv1-5"
# Only the safetensors copy of the face encoder; the repo also holds a 2.5 GB pytorch_model.bin duplicate.
ENCODER_FILES = ["models/image_encoder/config.json", "models/image_encoder/model.safetensors"]
DEFAULT_NEGATIVE = (
    "text, watermark, logo, signature, extra fingers, extra limbs, deformed hands, blurry, lowres, "
    "jpeg artifacts, scary, horror, violence, photo of adult, frame, border"
)


def log(*parts):
    print(*parts, flush=True)


def device_plan():
    import torch

    if torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        vram = props.total_memory / 2**30
        if vram >= 11:
            mode = "gpu"
        elif vram >= 7:
            mode = "model-offload"
        else:
            mode = "sequential-offload"
        return "cuda", torch.float16, mode, f"{props.name}, {vram:.1f} GB"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps", torch.float16, "gpu", "Apple GPU (MPS)"
    return "cpu", torch.bfloat16, "cpu", "no GPU found, using the CPU (very slow)"


def pick_model(requested="auto"):
    """sdxl or light. Intel Macs get light: no usable GPU, and their CPUs run SDXL at hours per picture."""
    import platform

    choice = os.environ.get("STORY_MODEL") or requested or "auto"
    if choice in ("sdxl", "light"):
        return choice
    device = device_plan()[0]
    if device == "cpu" and sys.platform == "darwin" and platform.machine() == "x86_64":
        return "light"
    return "sdxl"


def picture_size(model, width, height):
    """The light engine draws at about 768 px wide (its native scale). Sizes are kept to multiples of 8."""
    if model != "light":
        return width, height
    scale = 768 / max(width, height)
    return int(width * scale) // 8 * 8, int(height * scale) // 8 * 8


def find_face(gray, w):
    """Tries several OpenCV face finders, strict first. Returns (x, y, size) or None."""
    import cv2

    tries = [
        ("haarcascade_frontalface_default.xml", 5, False),
        ("haarcascade_frontalface_alt2.xml", 3, False),
        ("haarcascade_profileface.xml", 3, False),
        ("haarcascade_profileface.xml", 3, True),
    ]
    min_side = max(40, w // 25)
    for name, neighbours, flip in tries:
        try:
            cascade = cv2.CascadeClassifier(cv2.data.haarcascades + name)
            img = cv2.flip(gray, 1) if flip else gray
            faces = cascade.detectMultiScale(img, scaleFactor=1.08, minNeighbors=neighbours, minSize=(min_side, min_side))
        except (AttributeError, cv2.error):  # builds without the face finder
            return None
        if len(faces):
            x, y, fw, fh = max(faces, key=lambda f: f[2] * f[3])
            if flip:
                x = w - x - fw
            return int(x), int(y), int(max(fw, fh))
    return None


def crop_face(photo, out_file, box=None):
    """Saves a square crop around the child's face for the face adapter.
    box = [x, y, size] in photo pixels (after rotation) skips detection."""
    import numpy as np
    import cv2
    from PIL import Image, ImageOps

    img = ImageOps.exif_transpose(Image.open(photo)).convert("RGB")
    w, h = img.size
    found = True
    if box:
        x, y, side = [float(v) for v in box]
        cx, cy = x + side / 2, y + side / 2
        side = side * 1.15
    else:
        face = find_face(cv2.cvtColor(np.array(img), cv2.COLOR_RGB2GRAY), w)
        if face:
            x, y, fs = face
            cx, cy, side = x + fs / 2, y + fs / 2 - fs * 0.08, fs * 1.7
        else:
            found = False
            cx, cy, side = w / 2, h * 0.4, min(w, h) * 0.8
    side = min(side, w, h)
    left = int(max(0, min(w - side, cx - side / 2)))
    top = int(max(0, min(h - side, cy - side / 2)))
    crop = img.crop((left, top, left + int(side), top + int(side))).resize((512, 512), Image.LANCZOS)
    crop.save(out_file)
    return crop, found


def place(pipe, device, dtype, mode):
    if mode in ("gpu", "cpu"):
        # One dtype for every part: some library versions keep the text encoders in their file format (fp16),
        # which a CPU cannot run.
        pipe.to(device, dtype)
    elif mode == "model-offload":
        pipe.enable_model_cpu_offload()
    elif mode == "sequential-offload":
        pipe.enable_sequential_cpu_offload()
    pipe.enable_vae_tiling()


def load_pipeline(quality):
    import torch
    from diffusers import AutoencoderKL, DPMSolverMultistepScheduler, EulerDiscreteScheduler, StableDiffusionXLPipeline
    from transformers import CLIPVisionModelWithProjection

    device, dtype, mode, _ = device_plan()
    encoder = CLIPVisionModelWithProjection.from_pretrained(ADAPTER_REPO, subfolder="models/image_encoder", torch_dtype=dtype)
    vae = AutoencoderKL.from_pretrained(VAE_MODEL, torch_dtype=dtype)
    kwargs = {"variant": "fp16"} if dtype != torch.float32 else {}
    pipe = StableDiffusionXLPipeline.from_pretrained(
        BASE_MODEL, vae=vae, image_encoder=encoder, torch_dtype=dtype, use_safetensors=True, **kwargs
    )
    pipe.load_ip_adapter(ADAPTER_REPO, subfolder="sdxl_models", weight_name=ADAPTER_WEIGHTS)
    # Older diffusers load the adapter in its file format (fp16). Match the rest of the model.
    pipe.unet.to(dtype=dtype)
    if quality == "fast":
        pipe.load_lora_weights(LIGHTNING_REPO, weight_name=LIGHTNING_WEIGHTS)
        pipe.fuse_lora()
        pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
    else:
        pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config, use_karras_sigmas=True)
    place(pipe, device, dtype, mode)
    return pipe, device


def load_light_pipeline(quality):
    import torch
    from diffusers import DPMSolverMultistepScheduler, LCMScheduler, StableDiffusionPipeline
    from transformers import CLIPVisionModelWithProjection

    device, dtype, mode, _ = device_plan()
    if device == "cpu":
        dtype = torch.float32  # older CPUs run float32 natively and the light engine fits in memory with it
    encoder = CLIPVisionModelWithProjection.from_pretrained(ADAPTER_REPO, subfolder="models/image_encoder", torch_dtype=dtype)
    pipe = StableDiffusionPipeline.from_pretrained(
        LIGHT_MODEL, image_encoder=encoder, torch_dtype=dtype, use_safetensors=True,
        safety_checker=None, requires_safety_checker=False,
    )
    pipe.load_ip_adapter(ADAPTER_REPO, subfolder="models", weight_name=LIGHT_ADAPTER_WEIGHTS)
    pipe.unet.to(dtype=dtype)
    if quality == "fast":
        pipe.load_lora_weights(LCM_REPO)
        pipe.fuse_lora()
        pipe.scheduler = LCMScheduler.from_config(pipe.scheduler.config)
    else:
        pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config, use_karras_sigmas=True)
    place(pipe, device, dtype, "gpu" if mode in ("model-offload", "sequential-offload") else mode)
    return pipe, device


def download(model):
    from huggingface_hub import hf_hub_download, snapshot_download

    if model in ("sdxl", "all"):
        log("Downloading the SDXL picture models once. This is about 10 GB, so it takes a while.")
        snapshot_download(BASE_MODEL, allow_patterns=["*.json", "*.txt", "*fp16.safetensors", "tokenizer*/*"])
        snapshot_download(VAE_MODEL, allow_patterns=["*.json", "*.safetensors"])
        snapshot_download(ADAPTER_REPO, allow_patterns=[*ENCODER_FILES, f"sdxl_models/{ADAPTER_WEIGHTS}"])
        hf_hub_download(LIGHTNING_REPO, LIGHTNING_WEIGHTS)
    if model in ("light", "all"):
        log("Downloading the light picture models once. This is about 5 GB.")
        snapshot_download(
            LIGHT_MODEL,
            allow_patterns=[
                "model_index.json", "scheduler/*", "tokenizer/*", "*/config.json",
                "unet/diffusion_pytorch_model.safetensors", "vae/diffusion_pytorch_model.safetensors",
                "text_encoder/model.safetensors",
            ],
        )
        snapshot_download(ADAPTER_REPO, allow_patterns=[*ENCODER_FILES, f"models/{LIGHT_ADAPTER_WEIGHTS}"])
        snapshot_download(LCM_REPO, allow_patterns=["*.safetensors", "*.json"])
    log("Picture models ready.")


def arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


def main():
    if "--check" in sys.argv:
        _, _, mode, name = device_plan()
        log(f"GPU: {name}. Picture engine: {pick_model()}. Memory plan: {mode}.")
        return
    if "--download" in sys.argv:
        download(arg("--model") or pick_model())
        return
    if "--face-only" in sys.argv:
        job = json.load(open(sys.argv[1], encoding="utf-8"))
        _, found = crop_face(job["photo"], os.path.join(job["dir"], "face.png"), job.get("faceBox"))
        log("FACE found" if found else "FACE missing")
        return

    import torch

    job = json.load(open(sys.argv[1], encoding="utf-8"))
    out_dir = os.path.join(job["dir"], "images")
    os.makedirs(out_dir, exist_ok=True)

    face, found = crop_face(job["photo"], os.path.join(job["dir"], "face.png"), job.get("faceBox"))
    log("FACE found" if found else "FACE missing (no clear face in the photo, using the centre of the picture)")

    device, _, mode, name = device_plan()
    model = pick_model(job.get("model", "auto"))
    log(f"Using {name} ({mode}), picture engine: {model}.")
    quality = job.get("quality", "fast")
    if model == "light":
        pipe, device = load_light_pipeline(quality)
        steps, guidance = (6, 1.0) if quality == "fast" else (25, 6.5)
    else:
        pipe, device = load_pipeline(quality)
        steps, guidance = (8, 0.0) if quality == "fast" else (30, 6.0)
    width, height = picture_size(model, int(job["width"]), int(job["height"]))

    variants = max(1, min(4, int(job.get("variants", 1))))
    total = len(job["scenes"]) * variants
    negative = job.get("negative") or DEFAULT_NEGATIVE
    done = 0
    for scene in job["scenes"]:
        pipe.set_ip_adapter_scale(float(job.get("faceScale", 0.6)) if scene.get("hero", True) else 0.0)
        for v in range(variants):
            seed = int(job.get("seed", 1)) * 1000 + int(scene["id"]) * 10 + v
            generator = torch.Generator("cpu").manual_seed(seed)
            image = pipe(
                prompt=scene["prompt"],
                negative_prompt=negative if guidance > 1 else None,
                ip_adapter_image=face,
                num_inference_steps=steps,
                guidance_scale=guidance,
                width=width,
                height=height,
                generator=generator,
            ).images[0]
            name = f"scene-{int(scene['id']):02d}-{'abcd'[v]}.png"
            image.save(os.path.join(out_dir, name))
            done += 1
            log(f"PROGRESS {done} {total} {name}")


if __name__ == "__main__":
    main()
