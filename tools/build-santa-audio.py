"""Regenerate Reindeer Royale's English Santa clips using local Kokoro model files."""

import argparse
import json
import subprocess
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import onnxruntime
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parents[1]
SAMPLE_RATE = 24000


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
        "preview": "Ho, ho, ho! Merry Christmas! Santa here, ready to call the reindeer races!",
        "off": "And the reindeer are off!",
        "cutoff": "No more bets! Mittens off!",
    }
    for index, ordinal in enumerate(["one", "two", "three", "four"], 1):
        cues[f"start{index}"] = f"Race {ordinal} starts in three!"
    for roll in game["rolls"]:
        total, name, bonus = roll["total"], roll["name"], roll["bonusMove"]
        roll_call = totals[total - 2]
        cues[f"roll{total}"] = f"{roll_call}! {name} moves one."
        if bonus > 1:
            cues[f"boost{total}"] = f"{roll_call}! {name} jumps {moves[bonus]}!"
    for index, name in enumerate(game["racers"]):
        cues[f"cross{index}"] = f"{name} crosses the cutoff line."
        cues[f"win{index}"] = f"{name} wins! Ho, ho, ho!"
    return cues


def make_clip(model, cue, text):
    fast = cue.startswith(("roll", "start", "boost", "cross")) or cue == "off"
    clip, rate = model.create(text, voice="am_santa", speed=1.18 if fast else 1.0, lang="en-us")
    audible = np.flatnonzero(np.abs(clip) > .013)
    if rate != SAMPLE_RATE or len(audible) < 300:
        raise ValueError(f"Kokoro returned an invalid clip for {cue}")
    clip = clip[max(0, audible[0] - 720):audible[-1] + 1080]
    level = min(.82 / np.max(np.abs(clip)), .115 / np.sqrt(np.mean(clip ** 2)))
    return np.pad(clip * level, (720, 1200))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", type=Path, help="Directory with the Kokoro ONNX model and voices")
    args = parser.parse_args()
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 4
    session = onnxruntime.InferenceSession(
        str(args.models / "kokoro-v1.0.int8.onnx"), sess_options=options,
        providers=["CPUExecutionProvider"],
    )
    model = Kokoro.from_session(session, str(args.models / "voices-v1.0.bin"))

    timings = {}
    pieces = []
    position = 0
    for cue, text in dialogue().items():
        clip = make_clip(model, cue, text)
        timings[cue] = [round(position / SAMPLE_RATE, 6), round(len(clip) / SAMPLE_RATE, 6), text]
        pieces.append(clip)
        position += len(clip)
        print(f"{cue}: {len(clip) / SAMPLE_RATE:.2f} s", flush=True)

    samples = np.concatenate(pieces).astype("<f4")
    subprocess.run([
        imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error",
        "-f", "f32le", "-ar", str(SAMPLE_RATE), "-ac", "1", "-i", "pipe:0",
        "-af", "highpass=f=65,lowpass=f=8900", "-c:a", "libmp3lame", "-b:a", "64k",
        str(ROOT / "assets/santa-race.mp3"),
    ], input=samples.tobytes(), check=True)

    header = ["// Timings in seconds for the prerecorded Santa audio sprite.", "export const santaLines = {"]
    entries = [f"  {cue}: {json.dumps(details, ensure_ascii=False)}," for cue, details in timings.items()]
    (ROOT / "santa-lines.mjs").write_text("\n".join(header + entries + ["};", ""]), encoding="utf-8")


if __name__ == "__main__":
    main()
