// Runs whatever external AI connector program the user configured in
// Settings and streams its answer back. The connector can be anything — a
// bundled Python script calling Claude, or a company's own program handling
// its own internal proxy/login — as long as it follows this tiny contract:
// read one JSON line of {"text", "question"} from stdin, then write its
// answer to stdout either as plain text lines or {"delta": "..."} JSON lines
// (either works, since a simple script may not bother with JSON output).
// Deliberately no API key/credential of any kind is passed in here — the
// connector owns its own login/key storage entirely, so this app stays
// provider-agnostic and never touches anyone's credentials.
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

#[cfg(windows)]
fn apply_no_window(cmd: &mut Command) {
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW — tokio's Command exposes this directly on Windows
}
#[cfg(not(windows))]
fn apply_no_window(_cmd: &mut Command) {}

// executor is the interpreter (e.g. "python", possibly with its own leading
// args like "py -3") and source is the connector script's own path, kept as
// two separate Settings fields rather than one combined string — passing
// source as a single arg (not shell_words-split) also means a path with
// spaces just works, no quoting needed.
pub async fn ask(
    executor: &str,
    source: &str,
    text: &str,
    question: &str,
    on_chunk: impl Fn(String) + Send + 'static,
    on_done: impl Fn() + Send + 'static,
    on_error: impl Fn(String) + Send + 'static,
) {
    let exec_parts = match shell_words::split(executor) {
        Ok(p) if !p.is_empty() => p,
        Ok(_) => {
            on_error("No AI executor is configured yet — set one in Settings".to_string());
            return;
        }
        Err(e) => {
            on_error(format!("Could not parse the configured AI executor: {e}"));
            return;
        }
    };
    if source.trim().is_empty() {
        on_error("No AI source script is configured yet — set one in Settings".to_string());
        return;
    }

    let mut cmd = Command::new(&exec_parts[0]);
    cmd.args(&exec_parts[1..]);
    cmd.arg(source);
    apply_no_window(&mut cmd);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            on_error(format!("Failed to start AI connector ({executor} {source}): {e}"));
            return;
        }
    };

    let payload = serde_json::json!({ "text": text, "question": question }).to_string();
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(payload.as_bytes()).await;
        let _ = stdin.write_all(b"\n").await;
        // Dropping closes our end, which is the EOF signal a script reading
        // all of stdin (e.g. Python's sys.stdin.read()) is waiting for.
    }

    // stderr is drained concurrently with stdout (a separate task), not
    // after — otherwise a chatty script could fill the stderr pipe buffer
    // and block while we're only reading stdout, deadlocking both sides.
    let stderr = child.stderr.take().unwrap();
    let err_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        let mut text = String::new();
        while let Ok(Some(line)) = lines.next_line().await {
            if !text.is_empty() { text.push('\n'); }
            text.push_str(&line);
        }
        text
    });

    let stdout = child.stdout.take().unwrap();
    let mut out_lines = BufReader::new(stdout).lines();
    while let Ok(Some(line)) = out_lines.next_line().await {
        if line.trim().is_empty() { continue; }
        // Accept either {"delta": "..."} or a bare text line, so the
        // simplest possible connector script doesn't need a JSON encoder.
        let delta = serde_json::from_str::<serde_json::Value>(&line)
            .ok()
            .and_then(|v| v.get("delta").and_then(|d| d.as_str()).map(|s| s.to_string()))
            .unwrap_or(line);
        on_chunk(delta);
    }

    let err_text = err_task.await.unwrap_or_default();
    match child.wait().await {
        Ok(status) if status.success() => on_done(),
        Ok(_) => on_error(if err_text.is_empty() { "AI connector exited with an error".to_string() } else { err_text }),
        Err(e) => on_error(format!("AI connector process error: {e}")),
    }
}
