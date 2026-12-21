"""Serve the game to browsers on your home network."""
from argparse import ArgumentParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
PUBLIC = {
    "/", "/index.html", "/styles.css", "/app.mjs", "/engine.mjs", "/rooms.mjs",
    "/assets/north-pole.webp", "/assets/frost-circuit.webp", "/assets/racers.webp",
    "/assets/gallop.webp", "/assets/elf-crowd.webp",
    "/santa-lines.mjs", "/assets/santa-race.mp3",
}


class GameHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        if urlsplit(self.path).path not in PUBLIC:
            self.send_error(404)
            return None
        return super().send_head()


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--bind", default="0.0.0.0")
    options = parser.parse_args()
    with ThreadingHTTPServer((options.bind, options.port), GameHandler) as server:
        print(f"Reindeer Royale is ready on port {options.port}.", flush=True)
        server.serve_forever()
