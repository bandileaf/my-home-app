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
  - ANTHROPIC_API_KEY is set in the environment by the app, from the key
    entered in the AI panel's settings.
"""
import json
import os
import sys
import urllib.error
import urllib.request

MODEL = "claude-sonnet-5-5"
API_URL = "https://api.anthropic.com/v1/messages"


def main():
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as e:
        print(f"Could not parse input JSON: {e}", file=sys.stderr)
        sys.exit(1)

    text = payload.get("text", "")
    question = payload.get("question", "")

    api_key = os.environ.get("ANTHROPIC_API_KEY", "")
    if not api_key:
        print(
            "ANTHROPIC_API_KEY is not set — enter your Claude API key in the AI panel's settings.",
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
