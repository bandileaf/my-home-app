import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import type { AppContext } from './App.types'

export function make_merge(ctx: AppContext) {
  const { set_merge_busy, set_merge_open, set_toast } = ctx

  async function browse_merge_output(current: string) {
    const picked = await save({ defaultPath: current, filters: [{ name: 'PDF', extensions: ['pdf'] }] }).catch(() => null)
    return picked ?? null
  }

  async function run_merge(paths: string[], output: string, open_after: boolean) {
    set_merge_busy(true)
    try {
      const pages = await invoke<number>('merge_pdfs', { paths, output })
      set_merge_open(false)
      set_toast(`Merged ${paths.length} files (${pages} pages) into ${output}`)
      if (open_after) await ctx.open_path(output)
    } catch (e) {
      set_toast(String(e))
    } finally {
      set_merge_busy(false)
    }
  }

  return { browse_merge_output, run_merge }
}
