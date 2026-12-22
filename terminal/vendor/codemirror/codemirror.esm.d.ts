// 필요한 부분만 선언한 최소 타입. 전체 타입은 각 패키지(@codemirror/*)에 있다.
export type Extension = unknown

export interface Line { from: number; to: number; number: number; text: string }
export interface Text {
  readonly length: number
  readonly lines: number
  toString(): string
  line(n: number): Line
  lineAt(pos: number): Line
  sliceString(from: number, to?: number): string
}
export interface SelectionRange { from: number; to: number; head: number; anchor: number; empty: boolean }
export interface ChangeSpec { from: number; to?: number; insert?: string }

export class EditorState {
  static create(config: { doc?: string; extensions?: Extension }): EditorState
  readonly doc: Text
  readonly selection: { main: SelectionRange; ranges: readonly SelectionRange[] }
}
export const EditorSelection: { cursor(pos: number): unknown; range(anchor: number, head: number): unknown }
export class Compartment { of(ext: Extension): Extension; reconfigure(ext: Extension): unknown }
export const Transaction: unknown

export interface ViewUpdate { docChanged: boolean; selectionSet: boolean; focusChanged: boolean; state: EditorState; view: EditorView }
export type Command = (view: EditorView) => boolean
export class EditorView {
  constructor(config: { state: EditorState; parent?: Element })
  readonly state: EditorState
  readonly dom: HTMLElement
  readonly scrollDOM: HTMLElement
  dispatch(spec: { changes?: ChangeSpec | ChangeSpec[]; selection?: unknown; effects?: unknown; scrollIntoView?: boolean }): void
  focus(): void
  destroy(): void
  static theme(spec: Record<string, Record<string, string>>, options?: { dark?: boolean }): Extension
  static updateListener: { of(fn: (update: ViewUpdate) => void): Extension }
  static lineWrapping: Extension
  static decorations: { of(set: DecorationSet): Extension }
  static scrollIntoView(pos: number, options?: { y?: 'nearest' | 'start' | 'end' | 'center' }): unknown
}
export class Decoration {
  static mark(spec: { class?: string }): Decoration
  static set(ranges: readonly unknown[], sort?: boolean): DecorationSet
  range(from: number, to?: number): unknown
}
export interface DecorationSet { readonly size: number }
export class MatchDecorator {
  constructor(config: { regexp: RegExp; decoration: Decoration | ((match: RegExpExecArray, view: EditorView, pos: number) => Decoration | null) })
  createDeco(view: EditorView): DecorationSet
  updateDeco(update: ViewUpdate, deco: DecorationSet): DecorationSet
}
export class ViewPlugin<V> {
  static fromClass<V>(cls: new (view: EditorView) => V, spec?: { decorations?: (plugin: V) => DecorationSet }): Extension
}
export const keymap: { of(bindings: readonly { key?: string; run?: Command; preventDefault?: boolean }[]): Extension }
export function lineNumbers(): Extension
export function highlightActiveLine(): Extension
export function highlightActiveLineGutter(): Extension
export function drawSelection(): Extension
export function highlightSpecialChars(): Extension
export function rectangularSelection(): Extension
export function crosshairCursor(): Extension

export function history(): Extension
export const historyKeymap: readonly { key?: string; run?: Command }[]
export const defaultKeymap: readonly { key?: string; run?: Command }[]
export const indentWithTab: { key?: string; run?: Command }
export const undo: Command
export const redo: Command

export function foldGutter(): Extension
export const foldKeymap: readonly { key?: string; run?: Command }[]
export const foldAll: Command
export const unfoldAll: Command
export const foldEffect: { of(range: { from: number; to: number }): unknown }
export const unfoldEffect: { of(range: { from: number; to: number }): unknown }
export function foldable(state: EditorState, from: number, to: number): { from: number; to: number } | null
export function foldedRanges(state: EditorState): { between(from: number, to: number, f: (from: number, to: number) => void): void }
export const foldService: { of(fn: (state: EditorState, lineStart: number, lineEnd: number) => { from: number; to: number } | null): Extension }
export function codeFolding(): Extension
export class HighlightStyle { static define(specs: { tag: unknown; [css: string]: unknown }[]): HighlightStyle }
export function syntaxHighlighting(style: HighlightStyle): Extension
export function bracketMatching(): Extension
export function indentOnInput(): Extension
export const indentUnit: { of(unit: string): Extension }
export function syntaxTree(state: EditorState): unknown

export function search(config?: { top?: boolean }): Extension
export const searchKeymap: readonly { key?: string; run?: Command }[]
export const openSearchPanel: Command
export function highlightSelectionMatches(): Extension

export function json(): Extension
export const tags: Record<string, unknown>
