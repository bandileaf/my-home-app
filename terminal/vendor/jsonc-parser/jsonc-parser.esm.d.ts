// 필요한 부분만 선언한 최소 타입. 전체 타입은 jsonc-parser 패키지에 있다.
export interface ParseError { error: number; offset: number; length: number }
export interface Edit { offset: number; length: number; content: string }
export interface FormattingOptions { tabSize?: number; insertSpaces?: boolean; eol?: string; insertFinalNewline?: boolean }
export function parse(text: string, errors?: ParseError[], options?: { allowTrailingComma?: boolean; disallowComments?: boolean }): unknown
export function format(text: string, range: undefined, options: FormattingOptions): Edit[]
export function applyEdits(text: string, edits: Edit[]): string
export function printParseErrorCode(code: number): string
export enum SyntaxKind { OpenBraceToken = 1, CloseBraceToken = 2, OpenBracketToken = 3, CloseBracketToken = 4, CommaToken = 5, ColonToken = 6, StringLiteral = 10, LineCommentTrivia = 12, BlockCommentTrivia = 13, EOF = 17 }
export function createScanner(text: string, ignoreTrivia?: boolean): { scan(): SyntaxKind; getTokenOffset(): number; getTokenLength(): number }
