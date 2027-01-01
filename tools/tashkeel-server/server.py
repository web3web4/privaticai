"""
The Arabic vowelling engines that reach this machine through Python.

`download` fetches the pinned weights once, `list` says whether they are on the
machine, and `serve` runs one engine on a free port of 127.0.0.1 and prints the
URL once it answers. The model hub is switched off for `list` and `serve`, so a
caption never triggers a download and nothing leaves the machine. One engine per
process: an engine that dies or grows cannot take the others down.

Both engines only ever add marks to the text they were sent. CATT labels its
letters. Kuwain is a base model, so it gets its own prompt, and the marks of its
answer are used only when the answer holds the same letters.
"""

import argparse
import json
import os
import shutil
import socket
import ssl
import sys
import threading
import unicodedata
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from zipfile import ZipFile

import numpy as np

CATT = "catt"
KUWAIN = "kuwain"


@dataclass(frozen=True)
class EngineSource:
    repo: str
    revision: str
    license: str
    access: str


# Pinned upstream sources. CATT and Kuwain are Apache-2.0 and public.
SOURCES = {
    CATT: EngineSource(
        "abjadai/catt",
        "v2",
        "Apache-2.0",
        "public GitHub release",
    ),
    KUWAIN: EngineSource(
        "Misraj/kuwain-1.5B",
        "main",
        "Apache-2.0",
        "public, ungated",
    ),
}


def cache_dir(engine: str) -> Path:
    if engine == CATT:
        return Path(__file__).resolve().parent / "catt-eo"
    root = os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface"))
    return Path(root) / "hub" / ("models--" + SOURCES[engine].repo.replace("/", "--"))


# The letters the encoder knows, in the order it was trained on: the Buckwalter
# ASCII codes sorted as text, with the three characters dropped that the
# training data removed — the tatweel, which draws a join and stands for no
# sound, the dagger alif, which no mark class predicts, and the alef wasla,
# which is read as the plain alef it is. The order is the ids, so it is fixed:
# `<PAD>` is 0, a space is 3, and `<MASK>` is last.
LETTERS = (
    ["<PAD>", "<BOS>", "<EOS>", " "]
    + list(
        "\u0634\u0624\u0621\u0630\u0625\u0623\u0627\u0636\u0639\u062d"
        "\u0635\u0637\u0649\u0638\u0628\u062f\u0641\u063a\u0647\u062c"
        "\u0643\u0644\u0645\u0646\u0629\u0642\u0631\u0633\u062a\u062b"
        "\u0648\u062e\u064a\u0632\u0622\u0626"
    )
    + ["<MASK>"]
)
LETTER_ID = {char: index for index, char in enumerate(LETTERS)}
PAD_ID = 0
SPACE_ID = 3

# The mark class the decoder picks for each letter, index = id. A combined
# mark is written shadda first, which is the order a voice reads it in.
MARKS = [
    "",
    "",
    "",
    "",
    "\u0651\u064f",
    "\u0651\u064c",
    "\u0651\u064e",
    "\u0651\u064b",
    "\u0651\u0650",
    "\u0651\u064d",
    "\u064b",
    "\u064d",
    "\u064c",
    "\u064e",
    "\u0650",
    "\u0652",
    "\u064f",
    "\u0651",
]
NO_MARK = 3

# The lam-alef ligatures are one character that is two letters, and each of
# them carries the marks of both.
LAM_ALEF = {
    "\ufefb": "\u0644\u0627",
    "\ufefc": "\u0644\u0627",
    "\ufef7": "\u0644\u0623",
    "\ufef8": "\u0644\u0623",
    "\ufef9": "\u0644\u0625",
    "\ufefa": "\u0644\u0625",
    "\ufef5": "\u0644\u0622",
    "\ufef6": "\u0644\u0622",
}

# The encoder reads an absolute position table that stops at 1024, so a longer
# sentence is labelled in pieces rather than failing.
MAX_LETTERS = 1000

# What a text can hold above or beside a letter: the vowel marks, the shadda,
# the dagger alif and a hamza or madda sign no letter took. None of them is a
# letter of its own, so none of them enters the letter stream.
MARK_CHARS = frozenset(chr(code) for code in range(0x064B, 0x0656)) | frozenset(
    "\u0670"
)

# A sign that only draws a join, and the signs above, all of which leave the
# letter stream rather than becoming a space inside a word.
DROPPED = MARK_CHARS | frozenset("\u0640")

# The signs that turn a waw, an alef or an alef maksura into a hamza carrier.
HAMZA_SIGN = frozenset("\u0653\u0654\u0655")
HAMZA_BASE = frozenset("\u0648\u0627\u0649")

# A letter carries one vowel, and the shadda beside it. Two marks of the same
# kind on one letter are a misspelling, and a voice reads them as one.
SHADDA = "\u0651"


def is_vowel(mark: str) -> bool:
    return mark != SHADDA and mark != "\u0670"


def combine_marks(marks: str) -> str:
    """
    One mark string for a letter, from the marks it holds.

    The shadda leads, which is the order a voice reads it in and the order the
    model was trained to emit, and the dagger alif closes; the rest keep the
    order Unicode sorts them.
    """
    return "".join(
        sorted(
            dict.fromkeys(marks),
            key=lambda m: (m != SHADDA, m == "\u0670", unicodedata.combining(m)),
        )
    )


def mark_run(text: str, origin: int) -> int:
    """Index just past the marks `text` carries on the character at `origin`."""
    end = origin + 1
    while end < len(text) and text[end] in MARK_CHARS:
        end += 1
    return end


def letter_stream(text: str) -> tuple[list[str], list[int]]:
    """
    The letters `text` shows the encoder, and which character each came from.

    The model reads Arabic letters and spaces and nothing else: a digit, a
    Latin word and punctuation all become a space, as they were in the training
    data. A mark the text already carries is left out, because it belongs to the
    letter beside it and the letter stays one letter. The positions say what
    happened — each is the index in `text` of the character that produced that
    letter, -1 for a space — which is how the marks go back onto the caller's
    own text rather than onto this lossy copy. A caption about "3 men" keeps
    its 3.
    """
    letters: list[str] = []
    origins: list[int] = []
    for index, char in enumerate(text):
        if char in LAM_ALEF:
            # Two letters in one character, and the origin of both is that one.
            letters.extend(LAM_ALEF[char])
            origins.extend((index, index))
        elif char == "\u0671":
            # The alef wasla is read as the plain alef it is written from.
            letters.append("\u0627")
            origins.append(index)
        elif char in LETTER_ID:
            letters.append(char)
            origins.append(index)
        elif char in HAMZA_SIGN and letters and letters[-1] in HAMZA_BASE:
            composed = unicodedata.normalize("NFC", letters[-1] + char)
            if len(composed) == 1 and composed in LETTER_ID:
                letters[-1] = composed
        elif char in DROPPED:
            continue
        else:
            letters.append(" ")
            origins.append(-1)
    # One space between the words, none doubled inside and none at either end.
    kept: list[str] = []
    positions: list[int] = []
    for char, origin in zip(letters, origins):
        if char == " " and (not kept or kept[-1] == " "):
            continue
        kept.append(char)
        positions.append(origin)
    while kept and kept[0] == " ":
        del kept[0], positions[0]
    while kept and kept[-1] == " ":
        kept.pop()
        positions.pop()
    return kept, positions


def split_for_length(letters: list[str]) -> list[list[str]]:
    """Pieces of at most MAX_LETTERS letters, cut only at a space."""
    pieces: list[list[str]] = []
    piece: list[str] = []
    for char in letters:
        if char == " " and len(piece) >= MAX_LETTERS:
            piece.append(char)
            pieces.append(piece)
            piece = []
            continue
        piece.append(char)
    if piece:
        pieces.append(piece)
    return pieces


class CattEncoderOnly:
    """
    The two ONNX graphs of the encoder-only release, run on the CPU.

    Encoder-only is not the autoregressive model with its loop taken out. What
    the release names a decoder is one linear layer over the encoder's own
    positions, so a single call labels every letter at once. Nothing is
    generated, so nothing can wander away from the sentence: no start token, no
    step limit, no end of sentence to wait for.
    """

    def __init__(self, directory: Path):
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.log_severity_level = 3
        self.encoder = ort.InferenceSession(
            str(directory / "encoder.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.decoder = ort.InferenceSession(
            str(directory / "decoder.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )

    def marks_for(self, letters: list[str]) -> list[str]:
        """One mark string per letter, empty where the letter takes none."""
        out: list[str] = []
        for piece in split_for_length(letters):
            ids = np.array([[LETTER_ID[char] for char in piece]], dtype=np.int64)
            # A single unpadded sentence is true everywhere, but the graph was
            # exported against the padded batch and insists on the square mask.
            real = ids != PAD_ID
            mask = real.reshape(1, 1, 1, -1) & real.reshape(1, 1, -1, 1)
            encoded = self.encoder.run(
                None, {"src": ids, "src_mask": mask.astype(bool)}
            )[0]
            scores = self.decoder.run(None, {"enc_src": encoded})[0]
            predicted = np.argmax(scores, axis=-1)[0]
            # A space is not a letter and takes no mark, whatever the layer says.
            predicted[ids[0] == SPACE_ID] = NO_MARK
            out.extend(MARKS[int(index)] for index in predicted)
        return out


def merge_marks(held: str, predicted: list[str], slots: int) -> str:
    """
    The marks of one character: the ones it holds, plus the predicted ones that
    are missing. A vowel the text carries is never replaced or doubled.
    """
    current = held
    vowels = sum(1 for mark in current if is_vowel(mark))
    for mark in "".join(predicted):
        if mark in current:
            continue
        if is_vowel(mark):
            if vowels >= slots:
                continue
            vowels += 1
        current += mark
    return held if current == held else combine_marks(current)


def put_marks(text: str, origins: list[int], marks: list[str]) -> str:
    """
    `text` with each letter's predicted marks added at the place `origins` says
    the letter came from. Every other character stays as it is, so a caption is
    spoken as the vision model wrote it: its digits, Latin words, punctuation and
    spacing are never the engine's copy of them.
    """
    predicted: dict[int, list[str]] = {}
    for origin, mark in zip(origins, marks):
        if origin >= 0 and mark:
            predicted.setdefault(origin, []).append(mark)
    out: list[str] = []
    index = 0
    while index < len(text):
        end = mark_run(text, index)
        # A lam-alef is one character holding two letters: a vowel for each.
        slots = 2 if text[index] in LAM_ALEF else 1
        held = text[index + 1 : end]
        out.append(text[index] + merge_marks(held, predicted.get(index, []), slots))
        index = end
    return "".join(out)


def vowel_catt(model: CattEncoderOnly, text: str) -> str:
    letters, origins = letter_stream(text)
    if not letters:
        return text
    return put_marks(text, origins, model.marks_for(letters))


def transfer_marks(text: str, answer: str) -> str:
    """
    The marks of `answer` on the letters of `text`, or `text` as it came when
    the two do not hold the same letters in the same order: a generated answer
    that reworded anything is not this sentence.
    """
    wanted = [(c, o) for c, o in zip(*letter_stream(text)) if c != " "]
    given = [(c, o) for c, o in zip(*letter_stream(answer)) if c != " "]
    if [c for c, _ in wanted] != [c for c, _ in given]:
        return text
    marks = [answer[origin + 1 : mark_run(answer, origin)] for _, origin in given]
    return put_marks(text, [origin for _, origin in wanted], marks)


# A base model completes what it is shown instead of following an instruction, so
# one voweled pair teaches it the task and the shape of the answer. The example's
# own letters are not part of any caption, so it cannot leak into an answer.
KUWAIN_PROMPT = (
    "نص: ذهب المعلم الى المدرسة\n"
    "مشكول: ذَهَبَ الْمُعَلِّمُ اِلَى الْمَدْرَسَةِ\n"
    "نص: {text}\n"
    "مشكول:"
)


def vowel_kuwain(model, tokenizer, text: str) -> str:
    device = next(model.parameters()).device
    prompt = KUWAIN_PROMPT.format(text=text)
    inputs = tokenizer(prompt, return_tensors="pt").to(device)
    ids = model.generate(
        **inputs,
        max_new_tokens=min(max(len(text) * 3, 128), 512),
        do_sample=False,
        # A base model keeps writing further made-up lines; only the one it was
        # completing is an answer.
        stop_strings=["\n"],
        tokenizer=tokenizer,
        temperature=None,
        top_p=None,
        repetition_penalty=1.05,
        pad_token_id=tokenizer.pad_token_id
        if tokenizer.pad_token_id is not None
        else tokenizer.eos_token_id,
    )
    answer = tokenizer.decode(
        ids[0][inputs["input_ids"].shape[1]:],
        skip_special_tokens=True,
    )
    lines = answer.strip().splitlines()
    return transfer_marks(text, lines[0]) if lines else text


def download_opener() -> urllib.request.OpenerDirector:
    """
    An HTTPS opener that trusts the CA bundle the venv carries. A framework
    build of Python installs no certificates of its own and refuses every
    download until its "Install Certificates.command" has been run once.
    """
    import certifi

    context = ssl.create_default_context(cafile=certifi.where())
    handler = urllib.request.HTTPSHandler(context=context)
    return urllib.request.build_opener(handler)


def download(engine: str) -> None:
    from huggingface_hub import snapshot_download

    source = SOURCES[engine]
    if engine == KUWAIN:
        print(f"{engine}: {source.repo}@{source.revision}", flush=True)
        snapshot_download(source.repo, revision=source.revision)
        return
    # The setup script copies this file into the runtime directory and runs it
    # from there, so next to the script is where serve() will later look.
    dest = Path(__file__).resolve().parent
    archive = dest / "eo_model_onnx.zip"
    url = f"https://github.com/{source.repo}/releases/download/{source.revision}/{archive.name}"
    print(f"{engine}: {url}", flush=True)
    with download_opener().open(url) as response, archive.open("wb") as out:
        shutil.copyfileobj(response, out)
    target = dest / "catt-eo"
    try:
        target.mkdir(parents=True, exist_ok=True)
        with ZipFile(archive) as zipped:
            zipped.extractall(target)
    finally:
        archive.unlink(missing_ok=True)


def exit_when_closed(stream) -> None:
    stream.read()
    os._exit(0)


def serve(engine: str, port: int) -> None:
    from fastapi import FastAPI, HTTPException
    import uvicorn

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    # Every weight is loaded before the URL is printed, so a process that
    # answers is a process that can answer right away.
    if engine == CATT:
        model = CattEncoderOnly(cache_dir(CATT))
    else:
        from huggingface_hub import snapshot_download
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        source = SOURCES[KUWAIN]
        path = snapshot_download(
            source.repo,
            revision=source.revision,
            local_files_only=True,
        )
        tokenizer = AutoTokenizer.from_pretrained(
            path, trust_remote_code=False, local_files_only=True
        )
        model = AutoModelForCausalLM.from_pretrained(
            path,
            revision=source.revision,
            trust_remote_code=False,
            local_files_only=True,
            torch_dtype=torch.bfloat16 if torch.backends.mps.is_available() else torch.float32,
        )
        if torch.backends.mps.is_available():
            model = model.to("mps")
        model.eval()

    @app.post("/v1/tashkeel")
    async def tashkeel(body: dict):
        text = body.get("text")
        if not isinstance(text, str) or not text.strip():
            raise HTTPException(400, "text must be a non-empty string")
        if engine == CATT:
            answer = vowel_catt(model, text)
        else:
            answer = vowel_kuwain(model, tokenizer, text)
        return {"text": answer}

    listener = socket.socket()
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind(("127.0.0.1", port))
    listener.listen()
    url = f"http://127.0.0.1:{listener.getsockname()[1]}"
    print(json.dumps({"url": url}), flush=True)
    server = uvicorn.Server(
        uvicorn.Config(app, log_level="warning")
    )
    server.run(sockets=[listener])


def main() -> None:
    parser = argparse.ArgumentParser(description="Local Arabic vowelling engines.")
    parser.add_argument("command", choices=("download", "list", "serve"))
    parser.add_argument("--engine", choices=(CATT, KUWAIN), default=CATT)
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--exit-with-parent", action="store_true")
    args = parser.parse_args()
    if args.command == "download":
        download(args.engine)
        return
    # Weights must already be downloaded; inference never touches the network.
    os.environ["HF_HUB_OFFLINE"] = "1"
    if args.command == "list":
        print(
            json.dumps(
                {"engine": args.engine, "cached": cache_dir(args.engine).exists()}
            )
        )
        return
    if args.exit_with_parent:
        threading.Thread(
            target=exit_when_closed, args=(sys.stdin.buffer,), daemon=True
        ).start()
    serve(args.engine, args.port)


if __name__ == "__main__":
    main()
