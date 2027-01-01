# Dev Commands Reference

> Read this file when you run the pipeline, the web host, the model bench or the
> prompt lab. The quality gates are in [`AGENTS.md`](../AGENTS.md).

The repo has no `scripts/` directory. These are the daily loops.

## Pipeline self-test (no camera, no speakers)

Needs `pnpm build` first.

```sh
node packages/cli/dist/main.js --demo --once --plain --mute     # exit 0 = a sentence was produced
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute
```

Live run against the real camera that makes no noise:

```sh
node packages/cli/dist/main.js --source webcam --duration 20 --plain --mute
```

## Web host (no camera needed)

```sh
pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start
curl -s localhost:3000/api/state | head -c 400
curl -sN --max-time 6 localhost:3000/api/events | head
curl -s 'localhost:3000/api/health?refresh=1'
curl -s localhost:3000/api/sources | head -c 400   # camera/model picker data
curl -s 'localhost:3000/api/history?limit=3'       # the record (needs recording on)
```

## Speech models the app runs

The models Ollama cannot run (D54). Apple silicon; Python 3.10 or newer. The web
app starts `tools/speech-server/server.py` itself.

```sh
pnpm speech:setup                       # venv in ~/.privatic/speech-venv, Cohere and Whisper
pnpm speech:setup --non-commercial      # also Sirocco (CC BY-NC 4.0)
```

To call it directly, as the model bench does:

```sh
~/.privatic/speech-venv/bin/python tools/speech-server/server.py serve --port 8790
```

## CLI flags, keys and exit codes

Flags after a pnpm script need `run` and a separator:

```sh
pnpm run start -- --mode person --interval 3
pnpm run once  -- --plain --mute
```

Keys during a live run: `g` guide, `r` read, `f` find, `p` person, `s` social,
`h` hazard, `a` ask, `tab` next mode, `space` describe now, `m` mute, `q` quit.
`ask` answers the `--question` you started with.

Exit codes: `0` ok, `1` runtime failure (no frames or no output), `2` bad flags.

## Model bench

`tools/model-bench/` measures the figures `/models` shows. It needs `pnpm build`
and Ollama; `speech` needs macOS, and `tashkeel` downloads a public test set. For
a model the app runs, serve it as above and pass `--ollama http://127.0.0.1:8790`.

```sh
node tools/model-bench/run.mjs speech --models gemma4:e4b,gemma4:12b
node tools/model-bench/run.mjs translate --models gemma4:e4b
node tools/model-bench/run.mjs tashkeel --models ichkil,catt,kuwain,consensus,gemma4:e4b
node tools/model-bench/run.mjs vision --models qwen3-vl:2b-instruct
```

## Prompt lab

`tools/prompt-lab/` measures prompt changes on saved frames. It needs
`pnpm build`, a running web host for the frames, and Ollama.

```sh
node tools/prompt-lab/capture.mjs && node tools/prompt-lab/mkframes.mjs   # frames into tools/prompt-lab/data/ (git-ignored)
node tools/prompt-lab/run.mjs <label> 2                                   # language x mode x frame, writes data/result-<label>.json
node tools/prompt-lab/fails.mjs <label> <lang>                            # wrong or flagged answers for one language
```
