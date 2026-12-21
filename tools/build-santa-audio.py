"""Regenerate Santa's game audio with ElevenLabs Bill using included API credits."""

import argparse
import hashlib
import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SAMPLE_RATE = 24000
VOICE_ID = "pqHfZKP75CvOlQylNhV4"
MODEL_ID = "eleven_v4"
FORMAT = "mp3_44100_64"


def game_events():
    script = """
import {applyRoll,createRace,racers,referenceRules} from './engine.mjs';
const rolls = Array.from({length:11}, (_, index) => {
  const total = index+2;
  const first = applyRoll(createRace(),total,referenceRules);
  const second = applyRoll(first,total,referenceRules);
  return {total,name:racers[first.last].name,bonusMove:second.step};
});
console.log(JSON.stringify({racers:racers.map(racer=>racer.name),rolls}));
"""
    return json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", script], cwd=ROOT,
    ))


def dialogue():
    game = game_events()
    totals = ["Snake eyes", "Three", "Four", "Five", "Six", "Seven",
              "Eight", "Nine", "Ten", "Eleven", "Boxcars"]
    moves = ["", "one", "two", "three", "four"]
    cues = {
        "preview": (
            "[chuckles] Ho, ho, ho! Merry Christmas, folks. Santa here! "
            "[excited] Hold onto your stockings! Rudolph and Blitzen are neck and neck!"
        ),
        "off": "[excited] And the reindeer are off!",
        "cutoff": "No more bets! Mittens off!",
        "close": "[excited] Hold onto your stockings! They're neck and neck!",
    }
    for index, ordinal in enumerate(["one", "two", "three", "four"], 1):
        cues[f"start{index}"] = f"Race {ordinal} starts in three!"
    for roll in game["rolls"]:
        total, name, bonus = roll["total"], roll["name"], roll["bonusMove"]
        roll_call = totals[total - 2]
        cues[f"roll{total}"] = f"{roll_call}! {name} moves one."
        if bonus > 1:
            cues[f"boost{total}"] = f"[excited] {roll_call}! {name} jumps {moves[bonus]}!"
    for index, name in enumerate(game["racers"]):
        cues[f"cross{index}"] = f"{name} crosses the cutoff line."
        cues[f"win{index}"] = f"{name} wins! [chuckles] Ho, ho, ho!"
        cues[f"winClose{index}"] = f"[excited] What a finish! {name} wins!"
    return cues


def credential(env_file):
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key and env_file:
        for line in env_file.read_text(encoding="utf-8-sig").splitlines():
            name, equal, value = line.partition("=")
            if equal and name.strip() == "ELEVENLABS_API_KEY":
                key = value.strip().strip('"').strip("'")
                break
    if not key:
        raise SystemExit("Set ELEVENLABS_API_KEY or supply a private environment file.")
    return key


def request(key, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    try:
        with urlopen(Request("https://api.elevenlabs.io/v1/" + path, data=data,
                             headers={"xi-api-key": key, "Content-Type": "application/json"}),
                     timeout=65) as response:
            return response.read()
    except HTTPError as error:
        raise RuntimeError(f"ElevenLabs returned HTTP {error.code} for {path}.") from None


def clip_path(cache, text):
    identity = f"{VOICE_ID}\n{MODEL_ID}\n{FORMAT}\n{text}".encode()
    return cache / (hashlib.sha256(identity).hexdigest() + ".mp3")


def make_clip(ffmpeg, key, cache, cue, text):
    path = clip_path(cache, text)
    if not path.exists():
        audio = request(key, f"text-to-speech/{VOICE_ID}?output_format={FORMAT}", {
            "model_id": MODEL_ID,
            "language_code": "en",
            "text": text,
        })
        path.write_bytes(audio)
    raw = subprocess.check_output([
        ffmpeg, "-loglevel", "error", "-i", str(path), "-f", "f32le",
        "-ac", "1", "-ar", str(SAMPLE_RATE), "pipe:1",
    ])
    clip = np.frombuffer(raw, dtype="<f4")
    audible = np.flatnonzero(np.abs(clip) > .013)
    if len(audible) < 300:
        raise ValueError(f"ElevenLabs returned an invalid clip for {cue}")
    clip = clip[max(0, audible[0] - 720):audible[-1] + 1080]
    target = 1.88 if cue.startswith(("roll", "boost")) else 2.75
    if cue not in {"preview", "close"} and len(clip) > target * SAMPLE_RATE:
        # Fit roll calls around the usual pace while preserving Bill's pitch.
        speed = len(clip) / (target * SAMPLE_RATE)
        clip = np.frombuffer(subprocess.check_output([
            ffmpeg, "-loglevel", "error", "-f", "f32le", "-ar", str(SAMPLE_RATE),
            "-ac", "1", "-i", "pipe:0", "-af", f"atempo={speed:.4f}", "-f", "f32le", "pipe:1",
        ], input=clip.tobytes()), dtype="<f4")
    level = min(.82 / np.max(np.abs(clip)), .115 / np.sqrt(np.mean(clip ** 2)))
    return np.pad(clip * level, (720, 1200))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", type=Path, help="Private environment file with the API key")
    parser.add_argument("--cache", required=True, type=Path, help="Directory for already generated clips")
    args = parser.parse_args()
    key = credential(args.env_file)
    args.cache.mkdir(parents=True, exist_ok=True)
    cues = dialogue()
    needed = sum(len(text) for text in cues.values() if not clip_path(args.cache, text).exists())
    if needed:
        subscription = json.loads(request(key, "user/subscription"))
        if needed > subscription["character_limit"] - subscription["character_count"]:
            raise SystemExit("The new clips would exceed the account's included credits.")
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    timings = {}
    pieces = []
    position = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = {cue:pool.submit(make_clip, ffmpeg, key, args.cache, cue, text)
                for cue, text in cues.items()}
        for cue, text in cues.items():
            clip = jobs[cue].result()
            caption = text.replace("[excited] ", "").replace("[chuckles] ", "")
            timings[cue] = [round(position / SAMPLE_RATE, 6), round(len(clip) / SAMPLE_RATE, 6), caption]
            pieces.append(clip)
            position += len(clip)
            print(f"{cue}: {len(clip) / SAMPLE_RATE:.2f} s", flush=True)

    samples = np.concatenate(pieces).astype("<f4")
    subprocess.run([
        ffmpeg, "-y", "-loglevel", "error",
        "-f", "f32le", "-ar", str(SAMPLE_RATE), "-ac", "1", "-i", "pipe:0",
        "-af", "highpass=f=65,lowpass=f=8900", "-c:a", "libmp3lame", "-b:a", "64k",
        "-metadata", "title=Reindeer Royale Santa Announcer | elevenlabs.io",
        str(ROOT / "assets/santa-race.mp3"),
    ], input=samples.tobytes(), check=True)

    header = ["// Timings in seconds for the prerecorded Santa audio sprite.", "export const santaLines = {"]
    entries = [f"  {cue}: {json.dumps(details, ensure_ascii=False)}," for cue, details in timings.items()]
    (ROOT / "santa-lines.mjs").write_text("\n".join(header + entries + ["};", ""]), encoding="utf-8")


if __name__ == "__main__":
    main()
