// JSON 계산을 화면 스레드 밖에서 한다. 큰 파일을 정리·검사하는 동안에도 화면이 멈추지 않게 하려는 것이다
import { check_json, format_json, has_comment, minify_json, type Indent } from './json_tools'

export type JobRequest =
  | { op: 'format'; text: string; indent: Indent }
  | { op: 'minify'; text: string }
  | { op: 'comment'; text: string }
  | { op: 'check'; text: string }
export type JobReply = { ok: true; text?: string; flag?: boolean } | { ok: false; error: string }

self.onmessage = (e: MessageEvent<JobRequest>) => {
  const job = e.data
  let reply: JobReply
  try {
    if (job.op === 'format') reply = { ok: true, text: format_json(job.text, job.indent) }
    else if (job.op === 'minify') reply = { ok: true, text: minify_json(job.text) }
    else if (job.op === 'comment') reply = { ok: true, flag: has_comment(job.text) }
    else reply = { ok: true, text: check_json(job.text) }
  } catch (err) {
    reply = { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  ;(self as unknown as Worker).postMessage(reply)
}
