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
  2. Create a file named "claude_token.txt" next to this script (same folder)
     containing just the key. (Not committed to source control — see the
     project's .gitignore.)
  3. Put it in D:\\workspace\\key.txt — a fixed path outside this repo
     entirely, so it's never at risk of being committed.
If no key is found, this script opens the browser straight to Anthropic's
key-creation page — there's no API to mint a key automatically (it's a
manual, human-only step on Anthropic's side), so that's the most "login"
that can be automated here. A company's own connector, if its backend
supports an actual OAuth/device-code login, can fully automate that part
instead — this app's contract doesn't care what happens before a connector
writes to stdout, only that it eventually does (or exits non-zero).
"""
import json
import os
import sys
import urllib.error
import urllib.request
import webbrowser

# Piped stdout/stderr (as opposed to a real console) fall back to the
# system's default codepage on Windows, which can't represent every
# character (e.g. "—") — forcing UTF-8 here matters for more than just that:
# without it, non-ASCII text in the actual streamed answer (Korean document
# content, Korean questions) could get mangled the same way when read back
# as UTF-8 on the Rust side.
sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

MODEL = "claude-sonnet-5-5"
API_URL = "https://api.anthropic.com/v1/messages"
# Anthropic has no self-service OAuth/device-login flow that mints an API
# key automatically — a human has to create one by hand on this page. We
# can't fully automate "login", but we can at least open the right page.
CONSOLE_KEYS_URL = "https://console.anthropic.com/settings/keys"


KEY_FILE_CANDIDATES = [
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "claude_token.txt"),
    r"D:\workspace\key.txt",
]


def load_api_key():
    env_key = os.environ.get("ANTHROPIC_API_KEY", "")
    if env_key:
        return env_key
    for key_file in KEY_FILE_CANDIDATES:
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

    # Strip any lone (unpaired) surrogate code points before they ever reach
    # json.dumps() below — a lone surrogate is a legal Python str character
    # but has no valid JSON/UTF-8 representation, and Anthropic's API
    # rejects the whole request if one slips through (seen in practice: a
    # PDF with a broken font's ToUnicode map can hand pdfium a stray
    # surrogate half, which survives as a single Python character here).
    text = payload.get("text", "").encode("utf-8", "surrogatepass").decode("utf-8", "replace")
    question = payload.get("question", "").encode("utf-8", "surrogatepass").decode("utf-8", "replace")

    api_key = load_api_key()
    if not api_key:
        # Best we can automate for "login": jump the user straight to the
        # page that creates a key, since there's no API for that step.
        try:
            webbrowser.open(CONSOLE_KEYS_URL)
        except Exception:
            pass
        print(
            f"No Claude API key configured — opened {CONSOLE_KEYS_URL} so you can "
            "create one. Set it as the ANTHROPIC_API_KEY environment variable, or "
            "save it to claude_token.txt next to this script, then ask again.",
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
