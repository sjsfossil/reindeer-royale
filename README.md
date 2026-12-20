# Reindeer Royale

A Christmas-themed browser race caller for your tabletop game.

## Play

On the Windows PC, run `py serve.py` from this folder. Open [localhost:8787](http://localhost:8787/) on the PC, or open `http://<PC IPv4 address>:8787/` in Safari on your iPhone or Edge on your Xbox. Connect the devices to the same network and keep the PC awake. Use `ipconfig` on the PC to find its address.

- **Randomized Game** rolls fresh dice for four races. In settings, you can adjust the number of seconds between rolls, commentary, and sound effects.
- **Recorded Games** offers 15 original, repeatable four-race sequences and four announcer styles using English browser speech.
- Choose **Start Race** when the table is ready. The app calls the cutoff and shows finishing positions, Snake Eyes, and Boxcars. Use the expand icon for TV view.

Use your tabletop board and tokens to place and settle bets. Run `node --test engine.test.mjs` to verify the shared-number bonuses, cutoff, ties, and simulation calibration.
