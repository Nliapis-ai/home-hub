<#
Builds, signs and verifies a Home Hub release APK.

Run this in YOUR OWN terminal. It asks for the release key password and never
writes it to disk, to the command line or to the repository. The password is
exported to Gradle only for the build and removed afterwards.

Needs JAVA_HOME (JDK 17+) and an Android SDK (ANDROID_HOME or android/local.properties).
See docs/RELEASING.md.
#>
param(
  [string]$KeyFile = (Join-Path $HOME 'home-hub-keys\home-hub-release.p12'),
  [string]$Alias = 'homehub'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Fail($message) { Write-Host "FAIL: $message" -ForegroundColor Red; exit 1 }
function Step($message) { Write-Host "`n== $message" -ForegroundColor Cyan }

if (-not $env:JAVA_HOME -or -not (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) { Fail 'Set JAVA_HOME to a JDK 17 or newer folder first.' }
if (-not (Test-Path $KeyFile)) { Fail "Release key not found: $KeyFile" }

# apksigner needs the SDK folder. Use ANDROID_HOME, or fall back to sdk.dir in android/local.properties.
if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT) {
  $props = Join-Path $root 'android\local.properties'
  if (Test-Path $props) {
    $line = Get-Content $props | Where-Object { $_ -match '^sdk\.dir=' } | Select-Object -First 1
    if ($line) { $env:ANDROID_HOME = ($line -replace '^sdk\.dir=', '') -replace '\\\\', '\' -replace '\\:', ':' }
  }
}
if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT) { Fail 'Android SDK not found. Set ANDROID_HOME to your SDK folder.' }

$dirty = git status --porcelain
if ($dirty) {
  Write-Host 'Warning: the working tree has uncommitted changes:' -ForegroundColor Yellow
  $dirty | ForEach-Object { Write-Host "  $_" }
  $answer = Read-Host 'Continue anyway? Type yes to continue'
  if ($answer -ne 'yes') { Fail 'Stopped. Commit or stash the changes first.' }
}

Step 'Checks without any key in the environment'
Remove-Item Env:HOME_HUB_KEYSTORE, Env:HOME_HUB_KEY_ALIAS, Env:HOME_HUB_KEY_PASSWORD -ErrorAction SilentlyContinue
$preset = $env:HOME_HUB_KEYSTORE_PASSWORD
Remove-Item Env:HOME_HUB_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
npm test; if ($LASTEXITCODE -ne 0) { Fail 'npm test failed.' }
npm run sync:android; if ($LASTEXITCODE -ne 0) { Fail 'sync:android failed.' }
npm run check:release; if ($LASTEXITCODE -ne 0) { Fail 'check:release failed.' }

Step 'Key password'
if ($preset) {
  $plain = $preset
} else {
  Write-Host 'Switch the keyboard to ENGLISH first. The password must be plain ASCII.'
  $secure = Read-Host 'Release key password' -AsSecureString
  $plain = [System.Net.NetworkCredential]::new('', $secure).Password
}
if ($plain -cnotmatch '^[\x20-\x7E]+$') { Fail 'The password has non-ASCII characters (is the keyboard on Greek?). Try again in English.' }

Step 'Signed release build'
try {
  $env:HOME_HUB_KEYSTORE = $KeyFile
  $env:HOME_HUB_KEY_ALIAS = $Alias
  $env:HOME_HUB_KEYSTORE_PASSWORD = $plain
  $env:HOME_HUB_KEY_PASSWORD = $plain
  & (Join-Path $root 'android\gradlew.bat') -p android clean assembleRelease
  if ($LASTEXITCODE -ne 0) { Fail 'The Gradle build failed. If the messages above mention the keystore or a password, the password or alias is wrong (keyboard on English?).' }
} finally {
  Remove-Item Env:HOME_HUB_KEYSTORE, Env:HOME_HUB_KEY_ALIAS, Env:HOME_HUB_KEYSTORE_PASSWORD, Env:HOME_HUB_KEY_PASSWORD -ErrorAction SilentlyContinue
  $plain = $null
}

$apk = Join-Path $root 'android\app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $apk)) { Fail 'app-release.apk was not produced (an unsigned build is named app-release-unsigned.apk).' }

Step 'Verify the signature'
node scripts/verify-apk.mjs $apk
if ($LASTEXITCODE -ne 0) { Fail 'Signature verification failed. Do not publish this APK.' }

$version = [regex]::Match((Get-Content 'android\app\build.gradle' -Raw), "versionName '([^']+)'").Groups[1].Value
$outDir = Join-Path $root 'verification'
New-Item -ItemType Directory -Force $outDir | Out-Null
$named = Join-Path $outDir "home-hub-$version-alpha.apk"
Copy-Item $apk $named -Force
$hash = (Get-FileHash $named -Algorithm SHA256).Hash.ToLower()
Set-Content -Path (Join-Path $outDir 'SHA256SUMS.txt') -Value "$hash  home-hub-$version-alpha.apk" -Encoding ASCII

Write-Host "`nDONE. Release candidate: $named" -ForegroundColor Green
Write-Host "SHA-256: $hash"
Write-Host 'Next: copy the "Signer certificate SHA-256" line above into docs/release-cert.sha256 after the first real release.'
Write-Host 'Do not upload anything until you have read docs/RELEASING.md section 5.'
