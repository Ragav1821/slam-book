param(
  [string]$Folder = "public/owner-photos",
  [int]$MaxWidth = 1000,
  [long]$Quality = 80
)

Add-Type -AssemblyName System.Drawing

$resolved = Resolve-Path $Folder
$files = Get-ChildItem -Path $resolved -File | Where-Object {
  $_.Extension -match '^\.(jpg|jpeg|png|bmp)$'
} | Sort-Object Name

$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
  Where-Object { $_.MimeType -eq 'image/jpeg' }
$encoderParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$encoderParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter(
  [System.Drawing.Imaging.Encoder]::Quality,
  $Quality
)

foreach ($file in $files) {
  $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
  $ms = New-Object System.IO.MemoryStream(,$bytes)
  $img = [System.Drawing.Image]::FromStream($ms)

  $newWidth = $img.Width
  $newHeight = $img.Height
  if ($img.Width -gt $MaxWidth) {
    $newWidth = $MaxWidth
    $newHeight = [int][Math]::Round($img.Height * ($MaxWidth / $img.Width))
  }

  $bmp = New-Object System.Drawing.Bitmap($newWidth, $newHeight)
  $gfx = [System.Drawing.Graphics]::FromImage($bmp)
  $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $gfx.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $gfx.DrawImage($img, 0, 0, $newWidth, $newHeight)

  $outName = [System.IO.Path]::GetFileNameWithoutExtension($file.Name) + ".jpg"
  $outPath = Join-Path $resolved $outName

  $gfx.Dispose()
  $img.Dispose()
  $ms.Dispose()

  $bmp.Save($outPath, $jpegCodec, $encoderParams)
  $bmp.Dispose()

  if ($file.FullName -ne $outPath) {
    Remove-Item $file.FullName -Force
  }
  Write-Host "Resized $outName ($($newWidth)x$($newHeight))"
}

node scripts/generate-gallery-manifest.mjs
