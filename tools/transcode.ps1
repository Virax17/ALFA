# Shrinks the reference film for the web with Windows' own encoder (no ffmpeg needed).
# Usage: powershell -File transcode.ps1 -Source <film.mp4> -OutDir <website\assets>
param(
    [Parameter(Mandatory = $true)][string]$Source,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [int]$Width = 1280,
    [int]$Height = 720,
    [int]$Bitrate = 2000000
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Transcoding.MediaTranscoder, Windows.Media.Transcoding, ContentType = WindowsRuntime]
$null = [Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType = WindowsRuntime]

$methods = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asOperation = ($methods | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asProgress = ($methods | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress`1' })[0]

function Wait-Operation($operation, [type]$type) {
    $task = $asOperation.MakeGenericMethod($type).Invoke($null, @($operation))
    $null = $task.Wait(-1)
    $task.Result
}

$sourceFile = Wait-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path $Source).Path)) ([Windows.Storage.StorageFile])
$folder = Wait-Operation ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync((Resolve-Path $OutDir).Path)) ([Windows.Storage.StorageFolder])
$target = Wait-Operation ($folder.CreateFileAsync('film.mp4', [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])

$mp4 = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp4([Windows.Media.MediaProperties.VideoEncodingQuality]::HD720p)
$mp4.Video.Width = $Width
$mp4.Video.Height = $Height
$mp4.Video.Bitrate = $Bitrate
$mp4.Video.FrameRate.Numerator = 25
$mp4.Video.FrameRate.Denominator = 1
$mp4.Audio = $null   # the reference film has no soundtrack

$transcoder = New-Object Windows.Media.Transcoding.MediaTranscoder
$prepared = Wait-Operation ($transcoder.PrepareFileTranscodeAsync($sourceFile, $target, $mp4)) ([Windows.Media.Transcoding.PrepareTranscodeResult])
if (-not $prepared.CanTranscode) { throw "Windows cannot transcode this file: $($prepared.FailureReason)" }
$task = $asProgress.MakeGenericMethod([double]).Invoke($null, @($prepared.TranscodeAsync()))
$null = $task.Wait(-1)
Get-Item (Join-Path (Resolve-Path $OutDir).Path 'film.mp4') | Select-Object Name, Length
