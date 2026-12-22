import type { JobReply, JobRequest } from './json_worker'

export type Job<T> = { done: Promise<T>; cancel: () => void }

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
