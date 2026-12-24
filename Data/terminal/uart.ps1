# UART(시리얼) 터미널. 설치 없이 PowerShell 의 .NET SerialPort 로 동작한다.
#   uart.ps1                      연결 가능한 COM 포트 목록
#   uart.ps1 COM3 115200          연결. 종료: Ctrl+Z (정상 종료, 종료 코드 0)
#   uart.ps1 COM3 115200 -Echo    입력한 글자를 화면에도 바로 보여 준다 (장치가 되돌려 주지 않을 때)
#   uart.ps1 COM3 115200 -Hex     받은 데이터를 16진수로 보여 준다 (이상한 글자가 올 때 속도/설정 확인용)
#   uart.ps1 COM3 115200 -Test    loopback 시험: TX 와 RX 핀을 직접 이어 놓고 실행하면 보낸 것이 그대로 돌아오는지 확인한다
# family_terminal 의 프로필 명령줄 예 (전체 경로를 쓴다):
#   powershell -NoProfile -ExecutionPolicy Bypass -File D:\...\uart.ps1 COM3 115200
# Ctrl+C 를 포함한 다른 Ctrl 키는 장치로 보낸다. 방향키는 ANSI 이스케이프로 보낸다.
param([string]$Port = '', [int]$Baud = 115200, [switch]$Echo, [switch]$Hex, [switch]$Test)

$names = [System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object

function Show-Ports {
  if ($names) { Write-Host ('연결 가능한 포트: ' + ($names -join ', ')) } else { Write-Host '연결 가능한 COM 포트가 없습니다.' }
}

if (-not $Port) {
  Show-Ports
  Write-Host '사용법: uart.ps1 <포트> [속도] [-Echo] [-Hex] [-Test]   예: uart.ps1 COM3 115200'
  return
}

$p = New-Object System.IO.Ports.SerialPort $Port, $Baud, 'None', 8, 'One'
$p.ReadTimeout = 200
if ($names -and ($names -notcontains $Port)) {
  Write-Host "$Port 포트가 없습니다."
  Show-Ports
  exit 1
}
try { $p.Open() } catch {
  Write-Host ("$Port 를 열 수 없습니다: " + $_.Exception.Message)
  Show-Ports
  exit 1
}

function Send-Text([string]$text) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
  $p.Write($bytes, 0, $bytes.Length)
}

if ($Test) {
  # loopback: 보낸 것이 그대로 돌아오는지 본다. 돌아오면 이 PC 의 포트와 속도 설정은 정상이다.
  $probe = 'UART-LOOPBACK-' + (Get-Random -Maximum 99999)
  $p.DiscardInBuffer()
  Send-Text $probe
  $got = ''
  $deadline = (Get-Date).AddSeconds(2)
  while ($got.Length -lt $probe.Length -and (Get-Date) -lt $deadline) {
    if ($p.BytesToRead) { $got += $p.ReadExisting() } else { Start-Sleep -Milliseconds 20 }
  }
  $p.Close()
  if ($got -eq $probe) { Write-Host "PASS  $Port $Baud : 보낸 '$probe' 가 그대로 돌아왔습니다."; exit 0 }
  if ($got) { Write-Host "FAIL  $Port $Baud : 다른 데이터가 돌아왔습니다 (속도/설정이 다르거나 선이 불안정). 보냄: $probe  받음: $got"; exit 1 }
  Write-Host "FAIL  $Port $Baud : 아무것도 돌아오지 않았습니다. TX 와 RX 를 이었는지, 포트 번호가 맞는지 확인하세요."
  exit 1
}

[Console]::TreatControlCAsInput = $true
$decoder = [System.Text.Encoding]::UTF8.GetDecoder()
$buffer = New-Object byte[] 4096
Write-Host "[$Port $Baud 8N1 연결됨 - 종료: Ctrl+Z]"
$esc = [string][char]27   # Windows PowerShell 5.1 에는 `e 가 없어서 직접 만든다
$arrows = @{ UpArrow = "$esc[A"; DownArrow = "$esc[B"; RightArrow = "$esc[C"; LeftArrow = "$esc[D"; Home = "$esc[H"; End = "$esc[F"; Delete = "$esc[3~" }
try {
  while ($true) {
    $count = $p.BytesToRead
    if ($count) {
      $n = $p.Read($buffer, 0, [Math]::Min($count, $buffer.Length))
      if ($Hex) {
        [Console]::Write((($buffer[0..($n - 1)] | ForEach-Object { '{0:X2}' -f $_ }) -join ' ') + ' ')
      } else {
        $chars = New-Object char[] ($n + 4)
        $m = $decoder.GetChars($buffer, 0, $n, $chars, 0)
        [Console]::Write([string]::new($chars, 0, $m))
      }
    }
    if ([Console]::KeyAvailable) {
      $k = [Console]::ReadKey($true)
      if ($k.KeyChar -eq [char]26) { break }   # Ctrl+Z
      if ($arrows.ContainsKey([string]$k.Key)) { Send-Text $arrows[[string]$k.Key] }
      elseif ($k.KeyChar -ne [char]0) {
        Send-Text ([string]$k.KeyChar)
        if ($Echo) { [Console]::Write($(if ($k.KeyChar -eq "`r") { "`r`n" } else { [string]$k.KeyChar })) }
      }
    }
    Start-Sleep -Milliseconds 5
  }
} finally {
  [Console]::TreatControlCAsInput = $false
  $p.Close()
}
Write-Host ''
Write-Host '[종료]'
exit 0
