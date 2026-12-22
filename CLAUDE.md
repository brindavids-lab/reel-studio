# Reel Studio: instructions for Claude

Reel Studio is a local web app. A person drops a talking video into it, picks one of ten styles, picks fonts and
colours, and presses **Send to Claude**. You do the editing: transcribe, write the edit plan, render, check the result.
The person then downloads the finished video from the page.

Everything runs on their machine. Nothing is uploaded anywhere.

## If the person asks you to install or start it

1. Run `node scripts/setup.mjs`. It checks Node 18+, ffmpeg (with libass), and `uv` or Python.
2. Fix what it reports MISSING. Ask before installing system software. Typical commands:
   - Windows: `winget install Gyan.FFmpeg` and `winget install astral-sh.uv` (then open a new terminal)
   - macOS: `brew install ffmpeg uv`
   - Linux: `sudo apt install ffmpeg`, and `curl -LsSf https://astral.sh/uv/install.sh | sh`
3. Run `node scripts/setup.mjs --install-transcriber` once. It warms up the speech-to-text engine.
4. Start the app in the background: `node server.mjs --open`. It prints a `http://localhost:<port>` address
   (4173 unless taken). Tell the person to use that page. There are no npm packages to install.
5. Tell them: pick a video and a style, press **Send to Claude**, then come back and say "edit my reel".
6. For story movies for kids, the page is `http://localhost:<port>/story.html`. It needs the extra engines from
   `node scripts/setup.mjs --install-story` (see the Story Movie section).

If ffmpeg was installed in a place that is not on PATH, set `FFMPEG_DIR` to its folder.

## When the person says "edit my reel" (or presses Send to Claude)

Treat the job as the whole task. Work through these steps and report progress on the page as you go, because the page
shows what you write with `jobs.mjs status`.

1. **Find the job.** `node scripts/jobs.mjs next` prints the oldest submitted job as JSON. Read `settings`
   (style, fonts, colours, format, position, size, options) and `changes` (the person's own words, one request per
   line). If none is submitted, run `node scripts/jobs.mjs list` and ask which one.
2. **Say you started.** `node scripts/jobs.mjs status <id> working "Listening to your video" 10`
3. **Transcribe.** `node scripts/transcribe.mjs <id>` writes `jobs/<id>/words.json` (word-level timings). The default
   model is `small`. Use `node scripts/transcribe.mjs <id> medium` for accents or noisy audio, or `tiny` for a quick
   draft. Read the transcript and note any words it got wrong (names, brands, jargon).
4. **Look at the video.** `node scripts/frame.mjs <id> <seconds>` saves a still and prints its path. Read two or three
   stills (start, middle, end). Decide where the speaker's face and hands are, so captions never cover them.
5. **Write the edit plan** to `jobs/<id>/edit.json` (schema below). This is where your judgement matters most.
6. **Apply the person's requests.** Every line in `changes` must be reflected in `edit.json` or in `settings` inside
   `jobs/<id>/job.json` (for example "make the captions bigger" means `settings.captionSize = "big"`). If you cannot do
   one, say so plainly at the end instead of skipping it silently.
7. **Render.** `node scripts/render.mjs <id>` writes `jobs/<id>/output/reel-r<revision>.mp4` and sets the job to
   `done`. On failure it sets `error` with the reason and exits non-zero. Fix the cause and run it again.
8. **Check your work.** Extract frames from the finished video with `node scripts/frame.mjs <id> <seconds> output` at
   the title, a mid-caption moment, and a note if you added one. Read them. Confirm text is readable, off the face, and
   inside the frame. If something is wrong, fix `edit.json` and render again.
9. **Tell the person it is ready** and that they can download it on the page. Mention what you changed and anything you
   could not do.

If the person sends changes later (the page sets the job back to `submitted` with a higher `revision`), repeat from
step 1. You normally only need to redo steps 5 to 8, keeping the existing `words.json`.

### Optional: wait for jobs automatically

`node scripts/jobs.mjs wait` blocks until a job is submitted and then prints its id. Run it in the background if the
person wants you to start the moment they press the button.

## Story Movie: when the person says "make my story movie"

The page at `/story.html` lets a parent pick one of eight adventures (`config/adventures.json`), enter their child's
name, age, occasion and a few details, upload one photo, and press **Send to Claude**. You write the story, draw every
scene with the child's face, record a narrator, and build a 3 to 5 minute animated storybook movie. Everything runs on
their computer with free open-source models. Nothing is uploaded.

First time only: the engines must be installed. If `node scripts/setup.mjs` says "Story Movie engines not installed",
ask the person, then run `node scripts/setup.mjs --install-story` (about 15 GB of downloads, 10 to 30 minutes). It
needs `uv`. An NVIDIA GPU with 6 GB or more is advised. Without one, pictures run on the CPU at 1 to 3 minutes each
(16 GB of RAM needed).

Work through these steps and keep the page updated with `node scripts/story.mjs status <id> working "<message>" <pct>`.

1. **Find the job.** `node scripts/story.mjs next` prints the oldest submitted story. Then
   `node scripts/story.mjs brief <id>` prints everything you need: settings, the adventure with its story beats, the
   target scene count and word count, the format and the narrator voice. Read `changes` (one request per line).
2. **Say you started.** `node scripts/story.mjs status <id> working "Writing the story" 5`
3. **Look at the photo** (the `photo` path in the brief). Write a short, neutral `hero` description of what you see:
   apparent age, hair colour and style, eye colour, skin tone, glasses, plus the adventure's `outfit`. Example:
   `"a 6 year old boy with short curly brown hair and brown eyes, wearing a khaki explorer jacket and a small backpack"`.
   Never guess or mention anything beyond visible appearance.
4. **Write the story** to `stories/<id>/story.json` (schema below). This is where your judgement matters most.
   - Hit the target from the brief: 3 min is about 16 scenes and 380 words, 4 min about 21 scenes and 500 words,
     5 min about 26 scenes and 630 words. Keep to 5 minutes at most.
   - Follow the adventure's beats loosely. The child is the hero and solves the problem with kindness, courage or a
     clever idea. Use their first name often. Gentle peril only, no violence, nothing scary. A warm, satisfying ending.
   - Match the age: short sentences (under 20 words) for ages 2 to 5, a little richer for 8 and up.
   - Weave in the occasion (a birthday party at the end, a Christmas gift, a bedtime ending), the `occasionNote` and
     two or three of the `details` (pets, toys, favourite food). Put the relationship in the `dedication`, for example
     `"Happy 7th birthday, Josh! Love, Grandpa"`, using `fromName`.
   - Write narration in the narrator's language (see `voice.lang` in the brief).
5. **Record the narrator.** `node scripts/story-voice.mjs <id>` (a minute or two). It prints the movie length. If it is
   outside the chosen length by more than 30 seconds, edit the narration and run it again.
6. **Check the face crop.** `node scripts/story-images.mjs <id> --face-only` saves `stories/<id>/face.png`. Read it. It
   must show the child's whole face, centred. If it does not, look at the photo, set `"faceBox": [x, y, size]` (the
   face's top-left corner and width in photo pixels) in `story.json`, and run it again.
7. **Draw the scenes.** `node scripts/story-images.mjs <id>` draws `settings.variants` pictures per scene. This is the
   long step (about 1 minute per picture on a 6 to 8 GB GPU), so run it in the background and check the page progress.
   For a quick layout check before the real pictures, `--engine draft` makes placeholder cards in seconds.
8. **Choose the pictures.** Read the images in `stories/<id>/images/` (`scene-03-a.png`, `scene-03-b.png`...). For each
   scene set `"image"` in `story.json` to the best one: it looks like the child (compare with `face.png`), the hands and
   faces are clean, there is no stray text, and it matches the narration. Redraw bad scenes with a new seed:
   `node scripts/story-images.mjs <id> --scenes 4,9 --seed 2`. If the likeness is weak everywhere, try `--face 0.75`.
   If the result is stiff or copies the photo too much, try `--face 0.45`.
   Intel Macs use the light engine (DreamShaper 8, chosen by itself; force it anywhere with `--model light`). It
   follows prompts less closely: keep prompts short, put the main action first, and expect to redraw more scenes.
9. **Render.** `node scripts/story-render.mjs <id>` writes `stories/<id>/output/movie-r<revision>.mp4` and sets the
   story to `done`. On failure it sets `error` and exits non-zero. Fix the cause and run it again.
10. **Check your work.** `node scripts/story.mjs frame <id> <seconds>` at the title (3), two mid-story captions and the
   end card (the last 4 seconds). Read the stills. Confirm the text is readable and inside the frame.
11. **Tell the person it is ready** to download on the page. Say what you made, and anything you could not do.

If the person sends changes later (the story comes back as `submitted` with a higher `revision`), read `changes`. Edit
`story.json` and redo only what is needed: narration changes need step 5, picture complaints need step 8 with the
named scenes, then always render again.

### `story.json` schema

```json
{
  "title": "Josh and the Lost Dinosaur Valley",
  "hero": "a 6 year old boy with short curly brown hair, wearing a khaki explorer jacket",
  "dedication": "Happy 6th birthday, Josh! Love, Grandpa",
  "scenes": [
    { "id": 1, "narration": "Josh loved exploring...", "prompt": "{hero} peeking behind a huge waterfall, wide shot", "motion": "in" },
    { "id": 2, "narration": "...", "prompt": "a baby dinosaur crying under a giant leaf", "hero": false, "image": "scene-02-b.png" }
  ]
}
```

- **scenes[].narration**: what the narrator says. 1 to 3 sentences, 15 to 35 words.
- **scenes[].prompt**: the picture, under 50 words. Put `{hero}` where the child appears (it is replaced by `hero`).
  Describe the action, setting and camera (close-up, wide shot). The adventure's art style is added for you. Set
  `"hero": false` for scenes without the child.
- **scenes[].motion**: camera move, one of `in`, `out`, `left`, `right`, `up`, `down`, `still`. Optional, it varies by
  itself. **scenes[].pause**: extra seconds of quiet after the narration. **scenes[].image**: the chosen picture.
- Optional: `kicker` (title card line, default "A story starring <name>"), `starring`, `theEnd`, `cover` and
  `endScene` (scene ids for the title and end pictures), `voice`, `speed` (default 0.92), `faceScale`, `faceBox`,
  `style` (replaces the adventure's art style), `negative`, `model` (`auto`, `sdxl` or `light`).

Music: the movie gets a soft generated music bed. A family's own track wins if it exists at `stories/<id>/music.mp3`,
`music/<adventureId>.mp3` or `music/default.mp3` (any of mp3, wav, m4a, ogg, flac).

## `edit.json` schema

All fields are optional. Times are seconds in the **original** video.

```json
{
  "title": { "line1": "How I edit", "accent": "yap videos", "duration": 3.6 },
  "captionPosition": "lower",
  "emphasis": ["Barcelona", "free"],
  "fixes": { "clawed": "Claude", "bar the lona": "Barcelona" },
  "cuts": [[12.4, 14.0]],
  "notes": [{ "text": "violinist in Barcelona", "at": 2.5, "duration": 3, "x": 0.7, "y": 0.34 }]
}
```

- **title**: write one even when the person did not. `line1` is a short lead-in (2 to 4 words). `accent` is the hook,
  shown large in the title font. Keep it honest to what the video says. If `settings.titleText` is set, use that as
  `accent`.
- **captionPosition**: `upper`, `middle` or `lower`. Only set it when the person left captions on "Auto" and the face
  or hands are where the style's default would put the captions. Never override a position the person chose.
- **emphasis**: the 3 to 8 words that carry the message. They are drawn in the accent colour.
- **fixes**: single-word corrections for the transcript, keyed by what was written. Multi-word fixes will not match, so
  for those edit the `text` fields in `words.json` directly.
- **cuts**: ranges to remove: false starts, repeated takes, dead air longer than the silence cutter catches.
  Never cut mid-word. Use the word timings. Silence cutting itself is a setting (`tightenSilences`) and needs nothing
  here.
- **notes**: sticker callouts (`x` and `y` are fractions of the frame). Use sparingly, 0 to 3, for facts like places,
  dates and numbers. Keep them off the face. Skip notes entirely if the person asked for a clean look.

## Settings you will see in `job.json`

`styleId`, `format` (`9x16`, `4x5`, `1x1`, `16x9`), `captionSize` (`small`, `medium`, `big`), `captionPosition`
(`auto`, `upper`, `middle`, `lower`), `fit` (`auto`, `fill`, `blur`), `captionFont` / `titleFont` / `noteFont` (ids from
`config/fonts.json`), `textColor` / `accentColor` (hex), `tightenSilences`, `normalizeAudio`, `titleText`.
A missing font or colour means "use the style's default".

## Where things live

- `config/styles.json`: the ten styles. `config/fonts.json`: the font list. `fonts/`: the font files (all SIL OFL).
- `lib/ass.mjs`: turns the plan into captions, title, notes, progress bar. `scripts/render.mjs`: the ffmpeg pipeline.
- `public/`: the web page. `server.mjs`: the local server.
- `jobs/<id>/`: one folder per video with `source.*`, `job.json`, `words.json`, `edit.json`, `captions.ass`, `output/`.
  This folder is git-ignored. Never commit or upload it.
- Story Movie: `public/story.*` (page), `config/adventures.json`, `scripts/story*.mjs`, `scripts/story_images.py` and
  `scripts/story_voice.py` (the local models), `lib/stories.mjs`, `lib/music.mjs`. `stories/<id>/` holds `photo.jpg`,
  `face.png`, `story.json`, `voice.json`, `images/`, `voice/`, `output/`. `stories/` and `.story-env/` are git-ignored.
  Never commit or upload them. A child's photo is private.

## Adding a style or a font

- Style: add an object to `config/styles.json` (copy an existing one). It appears on the page automatically. Sizes are
  fractions of the 1080 px short side. Modes: `static`, `karaoke`, `pop`, `oneword`.
- Font: put a static `.ttf` in `fonts/`, keep its licence in `fonts/licenses/`, and add an entry to `config/fonts.json`
  (`family` must match the font's internal family name, set `bold` or `italic` to 1 only for those faces).

## Rules

- Never claim a render succeeded without the `Done:` line from `render.mjs`.
- Do not send the person's video, audio or transcript to any outside service. The same goes for a child's photo, name
  and story: the picture and voice models run on this computer and only download model files.
- The server only listens on 127.0.0.1. Do not change that.
