import type { FontFamily } from '../bridge'
import { json_defaults, json_extensions_default, json_tab_width_default, markdown_defaults, markdown_extensions_default, resolve_text_appearance, type ProfileSettings } from '../settings'
import { code_theme_default, json_theme_default, md_theme_default } from '../themes'
import { JsonAppearanceEditor, MarkdownAppearanceEditor } from './AppearanceEditor'
import { cards, ExtensionsInput, Toggle, WidthSelect } from './settings_controls'

// 설정 > 마크다운 / JSON 페이지. own: 그 예약 프로필(profiles.markdown / profiles.json)의 자기 값, patch: 그 프로필 값을 바꾼다
type PageProps = { own: ProfileSettings; patch: (change: ProfileSettings) => void; fonts: FontFamily[]; revision: number }

export function MarkdownPage({ own, patch, fonts, revision }: PageProps) {
  return (
      <>
        <h1>마크다운</h1>
        {cards([{ title: '시작할 때 도구 줄 고정', description: '끄면 도구 줄을 숨겨 두고, 문서 위쪽에 마우스를 올릴 때만 나타납니다.',
          control: <Toggle value={own.pinToolbar !== false} on_change={v => patch({ pinToolbar: v ? undefined : false })} /> },
        { title: '여는 확장자', description: '이 확장자의 파일을 마크다운 미리보기로 엽니다. 쉼표로 이어 쓰며, 끌어다 놓기·실행 인수·명령 팔레트의 Open 에 같이 쓰입니다.',
          control: <ExtensionsInput field="markdown-extensions" value={own.extensions ?? markdown_extensions_default}
            on_commit={list => patch({ extensions: list })} /> }])}
        <MarkdownAppearanceEditor key={`md-${revision}`} fonts={fonts}
          value={resolve_text_appearance(markdown_defaults, own)}
          md_theme={own.mdTheme ?? md_theme_default}
          on_md_theme={name => patch({ mdTheme: name === md_theme_default ? undefined : name })}
          code_theme={own.codeTheme ?? code_theme_default}
          on_code_theme={name => patch({ codeTheme: name === code_theme_default ? undefined : name })}
          is_set={key => own[key] !== undefined}
          on_change={change => patch(change)}
          on_reset={keys => patch(Object.fromEntries(keys.map(k => [k, undefined])))} />
      </>
  )
}

export function JsonPage({ own, patch, fonts, revision }: PageProps) {
  return (
      <>
        <h1>JSON</h1>
        {cards([
          { title: '시작할 때 도구 줄 고정', description: '끄면 도구 줄을 숨겨 두고, 편집기 위쪽에 마우스를 올릴 때만 나타납니다.',
            control: <Toggle value={own.pinToolbar !== false} on_change={v => patch({ pinToolbar: v ? undefined : false })} /> },
          { title: '탭을 공백으로 바꾸기', description: '켜면 파일을 열 때와 저장할 때 문서의 탭 글자를 모두 오른쪽 칸 수(2, 4, 8)의 공백으로 바꾸고, Tab 키도 공백을 넣습니다. 바뀐 내용은 저장하지 않은 변경으로 표시됩니다.',
            control: (
              <div className="tab-spaces">
                {own.tabToSpaces !== false && <WidthSelect field="tab-width" value={own.tabWidth ?? json_tab_width_default} on_pick={n => patch({ tabWidth: n === json_tab_width_default ? undefined : n })} />}
                <Toggle field="tab-to-spaces" value={own.tabToSpaces !== false} on_change={v => patch({ tabToSpaces: v ? undefined : false })} />
              </div>
            ) },
          { title: '파일 끝 공백 지우기', description: '켜면 파일을 열 때와 저장할 때 파일 맨 끝의 공백·탭·빈 줄·줄바꿈을 모두 지웁니다.',
            control: <Toggle field="trim-end" value={own.trimEnd !== false} on_change={v => patch({ trimEnd: v ? undefined : false })} /> },
          { title: 'JSON 확장자', description: '이 확장자의 파일을 JSON 편집기(Beautify, Minify, 접기, 문법 검사)로 엽니다. 값이 하나인 파일도, 한 줄에 하나씩 이어진 파일(.jsonl 등)도 같은 방식으로 다룹니다. 쉼표로 이어 쓰며, 끌어다 놓기·실행 인수·명령 팔레트의 Open 에 같이 쓰입니다.',
            control: <ExtensionsInput field="json-extensions" value={own.extensions ?? json_extensions_default}
              on_commit={list => patch({ extensions: list })} /> },
        ])}
        <JsonAppearanceEditor key={`json-${revision}`} fonts={fonts}
          value={resolve_text_appearance(json_defaults, own)}
          json_theme={own.jsonTheme ?? json_theme_default}
          on_json_theme={name => patch({ jsonTheme: name === json_theme_default ? undefined : name })}
          is_set={key => own[key] !== undefined}
          on_change={change => patch(change)}
          on_reset={keys => patch(Object.fromEntries(keys.map(k => [k, undefined])))} />
      </>
  )
}
