# Reindeer Royale

A Christmas-themed browser race caller for your tabletop game.

## Watch a live race together

Open [Reindeer Royale](https://sjsfossil.github.io/reindeer-royale/) and choose **Live Room**. One person creates the room, shares its code or invite link, and starts each race. Friends choose **Join Room** to watch the same dice and results from their own devices. Players still use their tabletop board to bet and settle the races. Rooms expire after six hours.

GitHub Pages serves the game and the Supabase `reindeer-rooms` Edge Function supplies the shared clock and revealed dice. The database setup is in `supabase/rooms.sql`. Only the room host's browser session stores the control key.

## Play

On the Windows PC, run `py serve.py` from this folder. Open [localhost:8787](http://localhost:8787/) on the PC, or open `http://<PC IPv4 address>:8787/` in Safari on your iPhone or Edge on your Xbox. Connect the devices to the same network and keep the PC awake. Use `ipconfig` on the PC to find its address.

- **Randomized Game** rolls fresh dice for four races. In settings, you can adjust the number of seconds between rolls, commentary, and sound effects.
- **Recorded Games** offers 15 original, repeatable four-race sequences.
- Santa calls the races in English in every mode. Use **Settings → Preview Santa** to hear him or turn **Santa commentary** off independently of the sound effects. The prerecorded voice clips were generated with Kokoro-82M's `am_santa` voice.
- Choose **Start Race** when the table is ready. The app calls the cutoff and shows finishing positions, Snake Eyes, and Boxcars. Use the expand icon for TV view.

Use your tabletop board and tokens to place and settle bets. Run `node --test engine.test.mjs` to verify the shared-number bonuses, cutoff, ties, and simulation calibration.
## Regenerating Santa's calls

The game plays a single MP3. Cue timings and captions are in `santa-lines.mjs`.

For audio development, install `kokoro-onnx==0.5.0` and `imageio-ffmpeg==0.6.0` in a Python environment. Download `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` into one folder. [Kokoro ONNX model files](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0)

Run `python tools/build-santa-audio.py <model-folder>` with Node on your PATH. The script reads the race engine for dice and movement lines and rebuilds the audio and timings without an API key.
