$content = Get-Content 'C:\Users\prajwal raj\Desktop\ai-voice-platform/backend/services/gemini/geminiLive.js'
$newContent = @()
$skipNext = $false
$skipCount = 0

foreach ($line in $content) {
  if ($skipNext) {
    $skipNext = $false
    continue
  }
  
  # Detect the second greetingStartTime declaration block (lines 146-156)
  if ($line -match '^\s+let greetingStartTime = null;$' -and $newLines.Count -gt 0) {
    # Check if we already have a greetingStartTime declaration earlier
    $found = $false
    foreach ($prevLine in $newLines) {
      if ($prevLine -match '^\s+let greetingStartTime = null;$') {
        $found = $true
        break
      }
    }
    if ($found) {
      # Skip this line and the next 10 lines (lines 146-156)
      $skipNext = $true
      continue
    }
  }
  
  $newLines += $line
}

$newContent = $newLines -join "`n"
$newContent | Set-Content 'C:\Users\prajwal raj\Desktop\ai-voice-platform/backend/services/gemini/geminiLive.js'
Write-Host "Fixed duplicate greetingStartTime declarations in geminiLive.js"
