# 키 입력 확인기 (loopback). COM 포트와 무관하게, 터미널이 키 입력을 프로그램에 제대로 전달하는지 본다.
# 누른 키마다 한 줄씩 "받은 값"을 보여 준다. 화면에 안 찍히는 키(Ctrl 조합, 방향키 등)도 확인할 수 있다.
#   loopback.ps1            시작. 종료: Ctrl+Z (종료 코드 0)
# 이 키 입력이 나오면 터미널의 키 입력 전달이 정상이다. 아무 줄도 안 나오면 입력이 프로그램까지 오지 않는 것이다.
# family_terminal 의 프로필 명령줄 예 (전체 경로를 쓴다):
#   powershell -NoProfile -ExecutionPolicy Bypass -File D:\...\loopback.ps1
[Console]::TreatControlCAsInput = $true
$count = 0
Write-Host '[키 입력 확인기] 키를 눌러 보세요. 한글, 붙여넣기, 방향키, Ctrl 조합도 됩니다. 종료: Ctrl+Z'
Write-Host ''
try {
  while ($true) {
    $k = [Console]::ReadKey($true)
    $ch = $k.KeyChar
    if ($ch -eq [char]26) { break }   # Ctrl+Z
    $count++
    $mods = @()
    if ($k.Modifiers -band [ConsoleModifiers]::Control) { $mods += 'Ctrl' }
    if ($k.Modifiers -band [ConsoleModifiers]::Alt)     { $mods += 'Alt' }
    if ($k.Modifiers -band [ConsoleModifiers]::Shift)   { $mods += 'Shift' }
    $code = [int]$ch
    $shown = if ($code -ge 32 -and $code -ne 127) { "'$ch'" } elseif ($code -eq 0) { '(없음)' } else { '(제어 문자)' }
    Write-Host ('{0,4}  키={1,-14} 글자={2,-12} 코드=U+{3:X4} ({3,5})  수식키={4}' -f $count, $k.Key, $shown, $code, $(if ($mods) { $mods -join '+' } else { '-' }))
  }
} finally {
  [Console]::TreatControlCAsInput = $false
}
Write-Host ''
Write-Host "[종료] 받은 키 $count 개"
exit 0
