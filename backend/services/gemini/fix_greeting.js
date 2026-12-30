$content = Get-Content 'C:\Users\prajwal raj\Desktop\ai-voice-platform/backend/services/gemini/geminiLive.js'
$lines = $content -split "`n"
$newLines = @()
$skipNext = $false

for ($i = 0; $i -lt $lines.Length; $i++) {
    if ($skipNext) {
        $skipNext = $false
        continue
    }
    if ($lines[i] -match '^\s*let greetingStartTime = null;$') {
        # Skip this line (first occurrence found earlier, this is duplicate)
        $skipNext = $true
        continue
    }
    $newLines += $lines[i]
}

$newContent = $newLines -join "`n"
Set-Content -Path 'C:\Users\prajwal raj\Desktop\ai-voice-platform/backend/services/gemini/geminiLive.js' -Value $newContent
Write-Host "Fixed duplicate greetingStartTime declaration"