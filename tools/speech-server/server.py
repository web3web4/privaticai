"""
Speech to text for the models Ollama cannot run, on Apple silicon.

The web app runs this itself: `list` says which models are downloaded, and
`serve` answers the OpenAI-compatible route the app already speaks to Ollama,
`POST /v1/audio/transcriptions`, on a free port of 127.0.0.1 that it prints once
the models are loaded. The model hub is switched off for both, so audio never
leaves the machine and nothing is fetched while it runs. `download` fetches the
models once.

The model a request names is the preferred one. The language decides which model
actually reads the audio, because a model asked for a language it was not trained
on writes confident nonsense: Cohere given Turkish answers in Japanese letters.

Cohere also decides whether anyone spoke at all. It answers silence and noise with
nothing, where Whisper answers "Thank you." and scores it as certain speech, and a
sentence nobody said must never reach a voice.
"""

import argparse
import asyncio
import io
import json
import logging
import os
import socket
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

COHERE = "cohere-transcribe-2.0"
WHISPER = "whisper-large-v3-turbo"
SIROCCO = "sirocco-asr-v1"
# Whisper finds the language and Cohere the speech, whichever model is asked for.
REQUIRED = (COHERE, WHISPER)


@dataclass(frozen=True)
class Repo:
    repo_id: str
    revision: str
    weights: str


# Pinned: Sirocco's repository carries the code that runs it, so a new commit
# there must not reach this machine without someone reading it.
REPOS = {
    COHERE: Repo(
        "mlx-community/cohere-transcribe-2.0-8bit",
        "062c60e1cbad7fdb2591235b569fb8ba6b709f8b",
        "model.safetensors",
    ),
    WHISPER: Repo(
        "mlx-community/whisper-large-v3-turbo",
        "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb",
        "weights.safetensors",
    ),
    SIROCCO: Repo(
        "AI71ai/Sirocco-ASR-v1",
        "c3abe7b714b0ae525bee8271d4f779ea961924e6",
        "model.safetensors",
    ),
}

COHERE_LANGUAGES = frozenset("ar de el en es fr it ja ko nl pl pt vi zh".split())
# The app hints an Egyptian room with the ISO 639-3 code.
ALIASES = {"arz": "ar"}
SAMPLE_RATE = 16_000
MAX_UPLOAD_BYTES = 25_000_000

log = logging.getLogger("speech-server")


def engine_for(model: str, language: str) -> str:
    """The model that reads `language` when a request names `model`."""
    if model == WHISPER:
        return WHISPER
    if model == SIROCCO and language == "ar":
        return SIROCCO
    return COHERE if language in COHERE_LANGUAGES else WHISPER


def normalize_language(code: str) -> str:
    code = code.strip().lower()
    return ALIASES.get(code, code)


class Engines:
    """The loaded models. Every method runs on the one thread that loaded them."""

    def __init__(self, paths: dict[str, str]) -> None:
        import mlx.core as mx
        from mlx_audio.stt import load

        self.mx = mx
        log.info("loading %s", WHISPER)
        self.whisper = load(paths[WHISPER])
        log.info("loading %s", COHERE)
        self.cohere = load(paths[COHERE])
        # Loaded on first use: 4 GB that a room not spoken in Arabic never needs.
        self.sirocco_path = paths.get(SIROCCO)
        self.sirocco = None
        self._warm_up()

    def _warm_up(self) -> None:
        """The first call of a model is several times slower than the next."""
        import numpy as np

        silence = np.zeros(SAMPLE_RATE, dtype=np.float32)
        self.detect(silence, [])
        self._read(COHERE, silence, "en")
        self._read(WHISPER, silence, "en")

    def _load_sirocco(self, path: str):
        import torch
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

        device = "mps" if torch.backends.mps.is_available() else "cpu"
        model = AutoModelForSpeechSeq2Seq.from_pretrained(
            path,
            trust_remote_code=True,
            dtype=torch.bfloat16 if device == "mps" else torch.float32,
        )
        return model.to(device).eval(), AutoProcessor.from_pretrained(path)

    def detect(self, audio, candidates: list[str]) -> str:
        from mlx_audio.stt.models.whisper.audio import (
            N_FRAMES,
            log_mel_spectrogram,
            pad_or_trim,
        )

        mel = log_mel_spectrogram(audio, n_mels=self.whisper.dims.n_mels)
        mel = pad_or_trim(mel, N_FRAMES, axis=-2).astype(self.mx.float16)
        _, probs = self.whisper.detect_language(mel)
        return max(candidates or probs, key=lambda code: probs.get(code, 0.0))

    def transcribe(
        self, model: str, audio, language: str, candidates: list[str]
    ) -> tuple[str, str, str]:
        """Returns the text, the language it was read as, and the model that read it."""
        language = language or self.detect(audio, candidates)
        engine = engine_for(model, language)
        # "auto", because the gate also sees languages Cohere cannot write.
        if engine != COHERE and not self._read(COHERE, audio, "auto"):
            return "", language, engine
        return self._read(engine, audio, language), language, engine

    def _read(self, engine: str, audio, language: str) -> str:
        if engine == COHERE:
            text = self.cohere.generate(
                audio, language=language, transcript_mode="clean"
            ).text
        elif engine == WHISPER:
            text = self.whisper.generate(
                audio,
                language=language,
                condition_on_previous_text=False,
                verbose=None,
            ).text
        else:
            if self.sirocco is None:
                log.info("loading %s", SIROCCO)
                self.sirocco = self._load_sirocco(self.sirocco_path)
            network, processor = self.sirocco
            text = network.transcribe(audio, processor=processor)
        return text.strip()


def decode_audio(data: bytes):
    import numpy as np
    import soundfile

    audio, rate = soundfile.read(io.BytesIO(data), dtype="float32", always_2d=True)
    mono = audio.mean(axis=1)
    if rate != SAMPLE_RATE:
        from mlx_audio.stt.utils import resample_audio

        mono = resample_audio(mono, rate, SAMPLE_RATE)
    return np.asarray(mono, dtype=np.float32)


def create_app(engines: Engines, worker: ThreadPoolExecutor, paths: dict[str, str]):
    from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.post("/v1/audio/transcriptions")
    async def transcriptions(
        request: Request,
        file: UploadFile = File(...),
        model: str = Form(...),
        language: str = Form(""),
        languages: str = Form(""),
    ):
        # A web page the user happens to have open must not spend this machine's
        # GPU. The app's server sends no Origin; a browser always does.
        if request.headers.get("origin"):
            raise HTTPException(403, "browsers may not call this server")
        if model not in paths:
            flag = " --non-commercial" if model == SIROCCO else ""
            raise HTTPException(
                404,
                f"model {model!r} is not downloaded; run: pnpm speech:setup{flag}",
            )
        data = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "the recording is larger than 25 MB")
        try:
            audio = decode_audio(data)
        except Exception as error:
            raise HTTPException(400, f"cannot read the audio: {error}") from error
        if audio.size == 0:
            return {"text": "", "language": None}
        candidates = [normalize_language(c) for c in languages.split(",") if c.strip()]
        started = time.perf_counter()
        try:
            text, heard, engine = await asyncio.get_running_loop().run_in_executor(
                worker,
                engines.transcribe,
                model,
                audio,
                normalize_language(language),
                candidates,
            )
        except Exception as error:
            log.exception("transcription failed")
            raise HTTPException(500, f"transcription failed: {error}") from error
        log.info(
            "%s as %s by %s: %.1fs of audio in %.2fs",
            model,
            heard,
            engine,
            audio.size / SAMPLE_RATE,
            time.perf_counter() - started,
        )
        return {"text": text, "language": heard}

    return app


def downloaded() -> dict[str, str]:
    """The folder of every model that is ready to load; none without REQUIRED."""
    from huggingface_hub import snapshot_download

    paths: dict[str, str] = {}
    for name, repo in REPOS.items():
        try:
            path = snapshot_download(
                repo.repo_id, revision=repo.revision, local_files_only=True
            )
        except FileNotFoundError:
            continue
        except Exception as err:
            # A model that is not in the cache raises FileNotFoundError. Anything
            # else is a broken install, and starting a new download is not the
            # fix for it, so it is reported as what it is.
            sys.exit(f"the speech model cache cannot be read: {err}")
        # An interrupted download leaves the folder without the weights.
        if Path(path, repo.weights).is_file():
            paths[name] = path
    return paths if all(name in paths for name in REQUIRED) else {}


def size_of(path: str) -> int:
    return sum(f.stat().st_size for f in Path(path).rglob("*") if f.is_file())


def list_models() -> None:
    models = [
        {"id": name, "size_bytes": size_of(path)} for name, path in downloaded().items()
    ]
    print(json.dumps(models))


def download(non_commercial: bool) -> None:
    from huggingface_hub import snapshot_download

    for name in [*REQUIRED, *([SIROCCO] if non_commercial else [])]:
        repo = REPOS[name]
        print(f"{name}: {repo.repo_id}@{repo.revision[:8]}", flush=True)
        snapshot_download(repo.repo_id, revision=repo.revision)


def exit_when_closed(stream) -> None:
    """The app holds this pipe open, so its end means the app is gone."""
    stream.read()
    os._exit(0)


def serve(port: int) -> None:
    import uvicorn

    paths = downloaded()
    if not paths:
        sys.exit("the speech models are not downloaded; run: pnpm speech:setup")
    listener = socket.socket()
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind(("127.0.0.1", port))
    worker = ThreadPoolExecutor(max_workers=1)
    engines = worker.submit(Engines, paths).result()
    if SIROCCO in paths:
        log.warning("%s is CC BY-NC 4.0: non-commercial use only", SIROCCO)
    server = uvicorn.Server(
        uvicorn.Config(create_app(engines, worker, paths), log_level="warning")
    )
    # Listening before the address is printed, so the first request waits in the
    # queue instead of being refused.
    listener.listen()
    url = f"http://127.0.0.1:{listener.getsockname()[1]}"
    print(json.dumps({"url": url}), flush=True)
    server.run(sockets=[listener])


def main() -> None:
    parser = argparse.ArgumentParser(description="Local speech-to-text models.")
    parser.add_argument("command", choices=("download", "list", "serve"))
    parser.add_argument(
        "--non-commercial",
        action="store_true",
        help=f"download {SIROCCO} too (CC BY-NC 4.0: never for a commercial or paid build)",
    )
    parser.add_argument("--port", type=int, default=0, help="0 takes a free one")
    parser.add_argument(
        "--exit-with-parent",
        action="store_true",
        help="exit when standard input closes",
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    if args.command == "download":
        download(args.non_commercial)
        return
    os.environ["HF_HUB_OFFLINE"] = "1"
    if args.command == "list":
        list_models()
        return
    if args.exit_with_parent:
        threading.Thread(
            target=exit_when_closed, args=(sys.stdin.buffer,), daemon=True
        ).start()
    serve(args.port)


if __name__ == "__main__":
    main()
