import type { JobReply, JobRequest } from './json_worker'

export type Job<T> = { done: Promise<T>; cancel: () => void }

// 작업마다 워커를 하나 띄워 계산하고 끝나면 없앤다. cancel 하면 계산을 멈추고 done 은 'cancelled' 로 거절된다
export function run_json_job(request: JobRequest): Job<JobReply> {
  const worker = new Worker(new URL('./json_worker.ts', import.meta.url), { type: 'module' })
  let stop: (reason: Error) => void = () => {}
  const done = new Promise<JobReply>((resolve, reject) => {
    stop = reject
    worker.onmessage = e => { resolve(e.data as JobReply); worker.terminate() }
    worker.onerror = e => { reject(new Error(e.message || 'worker error')); worker.terminate() }
    worker.postMessage(request)
  })
  return { done, cancel: () => { stop(new Error('cancelled')); worker.terminate() } }
}
