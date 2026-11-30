# 夜の見直し: 小さい AI（チャット用）を止め、正確な AI（gpt-oss-20b）で見直してから、小さい AI に戻す
# 使い方: pwsh -File scripts/nightly.ps1
# 見直しの間（数分）、チャットは「ただいま使えません。お電話で」と返す
# ログ: data/nightly.log
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Llama = Join-Path $env:USERPROFILE 'ai\llama.cpp\llama-server.exe'
$Models = Join-Path $env:USERPROFILE 'ai\llm_models'
$SmallArgs = @('-m', "$Models\qwen35_9b\Qwen3.5-9B-Q4_K_M.gguf", '-ngl', '99', '-c', '8192', '--host', '127.0.0.1', '--port', '8091')
$BigArgs = @('-m', "$Models\gpt-oss-20b-MXFP4.gguf", '-ngl', '99', '-c', '16384', '--host', '127.0.0.1', '--port', '8094')
$Log = Join-Path $Root 'data\nightly.log'
New-Item -ItemType Directory -Force (Join-Path $Root 'data') | Out-Null

function Write-Log($Text) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Text" | Add-Content -Path $Log -Encoding utf8 }

function Stop-Port($Port) {
  $c = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($c) { Stop-Process -Id $c.OwningProcess -Confirm:$false; Start-Sleep -Seconds 3; Write-Log "$Port の AI を止めた" }
}

function Wait-Ready($Port, $Seconds) {
  for ($i = 0; $i -lt $Seconds; $i += 2) {
    try { if ((Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2 -UseBasicParsing).StatusCode -eq 200) { return } } catch [System.Net.WebException], [System.Net.Http.HttpRequestException] { }
    Start-Sleep -Seconds 2
  }
  throw "$Port の AI が $Seconds 秒たっても起動しない"
}

function Start-Small {
  Start-Process -FilePath $Llama -ArgumentList $SmallArgs -WindowStyle Hidden | Out-Null
  Wait-Ready 8091 300
  # 起動直後の1回目は遅いので、ここで一度聞いて温めておく
  $body = '{"messages":[{"role":"user","content":"こんにちは"}],"max_tokens":8}'
  Invoke-WebRequest -Uri 'http://127.0.0.1:8091/v1/chat/completions' -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 300 -UseBasicParsing | Out-Null
  Write-Log '小さい AI を起動した'
}

Write-Log '夜の見直しを始める'
try {
  Stop-Port 8091
  Start-Process -FilePath $Llama -ArgumentList $BigArgs -WindowStyle Hidden | Out-Null
  Wait-Ready 8094 300
  Write-Log '正確な AI を起動した'
  Push-Location $Root
  try {
    $out = node src/cli-review.ts 'http://127.0.0.1:8094/v1/chat/completions' 2>&1
    Write-Log ($out -join ' ')
    if ($LASTEXITCODE -ne 0) { throw "見直しが失敗した（$LASTEXITCODE）" }
  } finally { Pop-Location }
} catch {
  Write-Log "失敗: $($_.Exception.Message)"
  throw
} finally {
  # 失敗しても、チャット用の小さい AI には必ず戻す
  Stop-Port 8094
  Start-Small
  Write-Log '夜の見直しを終えた'
}
