#!/usr/bin/env python3
"""Default AI connector for Family PDF's AI panel.

This is a plain, dependency-free Python 3 script (standard library only)
that calls Claude's Messages API. It exists to satisfy the app's own
contract, documented here so a replacement (e.g. a company's own script
talking to its own internal AI proxy) can be swapped in instead:

  - stdin: one line of JSON, {"text": "<document text>", "question": "..."}
  - stdout: the answer, streamed as it's generated, one JSON line per
    chunk: {"delta": "..."}. (A connector that can't stream may instead
    print its whole answer as a single such line.)
  - On any failure, print one line to stderr and exit with a non-zero code.

The app never sees or stores an API key — this script owns its own
credential entirely, deliberately outside the app's settings/session.toml.
To configure it, do ONE of:
  1. Set ANTHROPIC_API_KEY as a normal OS environment variable (e.g.
     `setx ANTHROPIC_API_KEY sk-ant-...` in a terminal, then restart the
     app so it inherits the new value), or
  2. Create a file named "api_key.txt" next to this script (same folder)
     containing just the key. (Not committed to source control — see the
     project's .gitignore.)
"""
import json
import os
import sys
import urllib.error
import urllib.request

# Piped stdout/stderr (as opposed to a real console) fall back to the
# system's default codepage on Windows, which can't represent every
# character (e.g. "—") — forcing UTF-8 here matters for more than just that:
# without it, non-ASCII text in the actual streamed answer (Korean document
# content, Korean questions) could get mangled the same way when read back
# as UTF-8 on the Rust side.
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

MODEL = "claude-sonnet-5-5"
API_URL = "https://api.anthropic.com/v1/messages"


def load_api_key():
    env_key = os.environ.get("ANTHROPIC_API_KEY", "")
    if env_key:
        return env_key
    key_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "api_key.txt")
    if os.path.exists(key_file):
        with open(key_file, "r", encoding="utf-8") as f:
            return f.read().strip()
    return ""


def main():
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as e:
        print(f"Could not parse input JSON: {e}", file=sys.stderr)
        sys.exit(1)

    text = payload.get("text", "")
    question = payload.get("question", "")

    api_key = load_api_key()
    if not api_key:
        print(
            "No Claude API key configured — set ANTHROPIC_API_KEY as an OS "
            "environment variable, or put it in api_key.txt next to this script.",
            file=sys.stderr,
        )
        sys.exit(1)

    prompt = f"Document content:\n{text}\n\nQuestion: {question}"
    body = json.dumps({
        "model": MODEL,
        "max_tokens": 4096,
        "stream": True,
        "messages": [{"role": "user", "content": prompt}],
    }).encode("utf-8")

    req = urllib.request.Request(
        API_URL,
        data=body,
        method="POST",
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
    )

    try:
        resp = urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        print(f"Claude API error {e.code}: {detail}", file=sys.stderr)
        sys.exit(1)
    except urllib.error.URLError as e:
        print(f"Could not reach Claude API: {e}", file=sys.stderr)
        sys.exit(1)

    # Anthropic's streaming response is Server-Sent Events: lines starting
    # with "data: " carry one JSON event each; we only care about the text
    # deltas. http.client (which urlopen returns) dechunks transparently, so
    # plain line-by-line reading works without any extra SSE library.
    for raw_line in resp:
        line = raw_line.decode("utf-8", errors="replace").strip()
        if not line.startswith("data:"):
            continue
        data = line[len("data:"):].strip()
        if not data:
            continue
        try:
            event = json.loads(data)
        except json.JSONDecodeError:
            continue
        if event.get("type") == "content_block_delta":
            delta = event.get("delta", {})
            if delta.get("type") == "text_delta":
                piece = delta.get("text", "")
                if piece:
                    print(json.dumps({"delta": piece}), flush=True)


if __name__ == "__main__":
    main()
