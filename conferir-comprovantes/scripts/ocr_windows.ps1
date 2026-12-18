# ocr_windows.ps1 - Windows bridge for conferir-comprovantes.
#
# Reads a JSON job batch on stdin, writes a JSON result batch on stdout.
# Everything goes through WinRT (Windows.Data.Pdf + Windows.Media.Ocr), so no
# external tool is required beyond Windows itself and PowerShell 5.1.
#
# stdin  : { "lang": "pt-BR", "jobs": [ { "id": "001", "path": "C:\\x.pdf",
#            "kind": "pdf"|"image", "attempt": 1 } ] }
# stdout : { "ok": true, "engine": "pt-BR", "results": [
#              { "id": "001", "ok": true, "text": "...", "width": 1200,
#                "height": 800, "pages": 1, "attempt": 1 } ] }
#
# attempt 1 = native render/decode. attempt >= 2 = upscale + grayscale +
# contrast through System.Drawing before OCR (small screenshots).
#
# WinRT cannot be used from PowerShell 7 (it was removed), so this must run
# under powershell.exe 5.1 and outside Constrained Language Mode.

[CmdletBinding()]
param(
    [string]$Lang = 'pt-BR'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing

# ---------------------------------------------------------------- await glue

$asTaskOperation = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
    })[0]

function Await {
    param($Operation, [Type]$ResultType)
    $task = $asTaskOperation.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    $task.Wait(-1) | Out-Null
    return $task.Result
}

function AwaitAction {
    param($Action)
    $task = $asTaskAction.Invoke($null, @($Action))
    $task.Wait(-1) | Out-Null
}

# ------------------------------------------------------------- winrt types

$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]

# OcrEngine refuses anything larger than 10000 px on either side.
$script:MaxDimension = 10000

# WinRT projections are inconsistent about IClosable: PdfPage projects a
# Dispose, PdfDocument does not. Release whatever is there and move on.
function Release-WinRt {
    param($Object)
    if ($null -eq $Object) { return }
    foreach ($name in @('Dispose', 'Close')) {
        try {
            $method = $Object.PSObject.Methods[$name]
            if ($null -ne $method) { $Object.$name(); return }
        }
        catch { }
    }
}

function New-OcrEngine {
    if ($Lang) {
        try {
            $language = [Windows.Globalization.Language]::new($Lang)
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
            if ($null -ne $engine) { return $engine }
        }
        catch { }
    }
    $fallback = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -eq $fallback) {
        throw "No OCR engine available: install a language pack (Configurações > Hora e idioma > Idioma)."
    }
    return $fallback
}

# ------------------------------------------------------------------ streams

function New-StreamFromBytes {
    param([byte[]]$Bytes)
    $memory = New-Object System.IO.MemoryStream -ArgumentList @(, $Bytes)
    return [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
}

function Read-StreamBytes {
    param($RandomAccessStream)
    $memory = New-Object System.IO.MemoryStream
    $RandomAccessStream.Seek(0) | Out-Null
    $input = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($RandomAccessStream)
    $input.CopyTo($memory)
    return $memory.ToArray()
}

function Get-SoftwareBitmap {
    param($RandomAccessStream)
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($RandomAccessStream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    return Await ($decoder.GetSoftwareBitmapAsync(
            [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
            [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
        )) ([Windows.Graphics.Imaging.SoftwareBitmap])
}

# ------------------------------------------------- image preprocessing (GDI+)

# Upscale and boost contrast on a grayscale copy. Tiny app screenshots
# (012 is 270 px wide) come out of OCR empty otherwise.
function Convert-ImageBytes {
    param([byte[]]$Bytes, [double]$Scale, [double]$Contrast)

    $sourceStream = New-Object System.IO.MemoryStream -ArgumentList @(, $Bytes)
    $source = [System.Drawing.Image]::FromStream($sourceStream)
    try {
        $width = [int][Math]::Round($source.Width * $Scale)
        $height = [int][Math]::Round($source.Height * $Scale)
        if ($width -lt 1) { $width = 1 }
        if ($height -lt 1) { $height = 1 }

        $bitmap = New-Object System.Drawing.Bitmap -ArgumentList $width, $height
        try {
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $graphics.DrawImage($source, 0, 0, $width, $height)
            }
            finally { $graphics.Dispose() }

            $rect = New-Object System.Drawing.Rectangle -ArgumentList 0, 0, $width, $height
            $imageAttributes = New-Object System.Drawing.Imaging.ImageAttributes
            try {
                $c = [single]$Contrast
                $t = [single](0.5 * (1.0 - $Contrast))
                $lumaR = [single](0.299 * $Contrast)
                $lumaG = [single](0.587 * $Contrast)
                $lumaB = [single](0.114 * $Contrast)
                $matrix = New-Object System.Drawing.Imaging.ColorMatrix
                $matrix.Matrix00 = $lumaR; $matrix.Matrix01 = $lumaG; $matrix.Matrix02 = $lumaB
                $matrix.Matrix10 = $lumaR; $matrix.Matrix11 = $lumaG; $matrix.Matrix12 = $lumaB
                $matrix.Matrix20 = $lumaR; $matrix.Matrix21 = $lumaG; $matrix.Matrix22 = $lumaB
                $matrix.Matrix33 = [single]1
                $matrix.Matrix40 = $t; $matrix.Matrix41 = $t; $matrix.Matrix42 = $t; $matrix.Matrix44 = [single]1
                $imageAttributes.SetColorMatrix($matrix)
                $graphics2 = [System.Drawing.Graphics]::FromImage($bitmap)
                try {
                    $graphics2.DrawImage($bitmap, $rect, 0, 0, $width, $height,
                        [System.Drawing.GraphicsUnit]::Pixel, $imageAttributes)
                }
                finally { $graphics2.Dispose() }
            }
            finally { $imageAttributes.Dispose() }

            $output = New-Object System.IO.MemoryStream
            $bitmap.Save($output, [System.Drawing.Imaging.ImageFormat]::Png)
            return $output.ToArray()
        }
        finally { $bitmap.Dispose() }
    }
    finally {
        $source.Dispose()
        $sourceStream.Dispose()
    }
}

# -------------------------------------------------------------- pdf -> png

function Get-PdfPagePng {
    param($Document, [int]$Index, [double]$Scale)

    $page = $Document.GetPage([uint32]$Index)
    try {
        $options = New-Object Windows.Data.Pdf.PdfPageRenderOptions
        $target = [double]$page.Size.Width * $Scale
        if ($target -gt $script:MaxDimension) { $target = $script:MaxDimension }
        if ($target -lt 1) { $target = 1 }
        $options.DestinationWidth = [uint32][Math]::Round($target)

        $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
        try {
            AwaitAction ($page.RenderToStreamAsync($stream, $options))
            return Read-StreamBytes $stream
        }
        finally { Release-WinRt $stream }
    }
    finally { Release-WinRt $page }
}

# ------------------------------------------------------------------- ocr

function Invoke-Ocr {
    param($Engine, $Bitmap)
    $result = Await ($Engine.RecognizeAsync($Bitmap)) ([Windows.Media.Ocr.OcrResult])
    if ($null -eq $result) { return '' }
    $lines = @()
    foreach ($line in $result.Lines) { $lines += $line.Text }
    return ($lines -join "`n")
}

function Convert-Job {
    param($Engine, $Job)

    $attempt = 1
    if ($null -ne $Job.attempt) { $attempt = [int]$Job.attempt }
    if ($attempt -lt 1) { $attempt = 1 }

    $path = [string]$Job.path
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "File not found: $path"
    }

    $kind = [string]$Job.kind
    $scale = 1.0
    $contrast = 1.0
    if ($attempt -ge 2) {
        $scale = 2.0
        $contrast = 1.6
        if ($attempt -ge 3) { $scale = 3.0; $contrast = 2.2 }
    }

    $texts = @()
    $pages = 1
    $width = 0
    $height = 0

    if ($kind -eq 'pdf') {
        $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
        $document = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
        try {
            $pages = [int]$document.PageCount
            if ($pages -lt 1) { throw "PDF has no pages: $path" }
            for ($i = 0; $i -lt $pages; $i++) {
                $bytes = Get-PdfPagePng -Document $document -Index $i -Scale $scale
                if ($attempt -ge 2) { $bytes = Convert-ImageBytes -Bytes $bytes -Scale 1.0 -Contrast $contrast }
                $stream = New-StreamFromBytes $bytes
                try {
                    $bitmap = Get-SoftwareBitmap $stream
                    try {
                        if ($width -eq 0) { $width = $bitmap.PixelWidth; $height = $bitmap.PixelHeight }
                        $texts += (Invoke-Ocr -Engine $Engine -Bitmap $bitmap)
                    }
                    finally { Release-WinRt $bitmap }
                }
                finally { Release-WinRt $stream }
            }
        }
        finally { Release-WinRt $document }
    }
    elseif ($kind -eq 'image' -or $kind -eq 'imagem') {
        $bytes = [System.IO.File]::ReadAllBytes($path)
        if ($attempt -ge 2) { $bytes = Convert-ImageBytes -Bytes $bytes -Scale $scale -Contrast $contrast }
        $stream = New-StreamFromBytes $bytes
        try {
            $bitmap = Get-SoftwareBitmap $stream
            try {
                $width = $bitmap.PixelWidth; $height = $bitmap.PixelHeight
                $texts += (Invoke-Ocr -Engine $Engine -Bitmap $bitmap)
            }
            finally { Release-WinRt $bitmap }
        }
        finally { Release-WinRt $stream }
    }
    else {
        throw "Unknown job kind: $kind"
    }

    return [ordered]@{
        id      = [string]$Job.id
        ok      = $true
        text    = ($texts -join "`n")
        width   = $width
        height  = $height
        pages   = $pages
        attempt = $attempt
    }
}

# ------------------------------------------------------------------- main

function Write-Result {
    param($Payload)
    $json = ConvertTo-Json -InputObject $Payload -Depth 8 -Compress
    [Console]::Out.Write($json)
    [Console]::Out.Flush()
}

try {
    $raw = [Console]::In.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($raw)) { throw "No JSON job batch on stdin." }
    $batch = ConvertFrom-Json -InputObject $raw
}
catch {
    Write-Result @{ ok = $false; error = "Bad request: $($_.Exception.Message)"; results = @() }
    exit 1
}

$engine = $null
$engineName = 'none'
try {
    $engine = New-OcrEngine
    $engineName = $engine.RecognizerLanguage.LanguageTag
}
catch {
    Write-Result @{ ok = $false; error = $_.Exception.Message; engine = 'none'; results = @() }
    exit 1
}

$results = @()
foreach ($job in $batch.jobs) {
    try {
        $results += (Convert-Job -Engine $engine -Job $job)
    }
    catch {
        # Await() estoura AggregateException com o erro real lá dentro; sem
        # desembrulhar, todo mundo vira "Um ou mais erros.".
        $excecao = $_.Exception
        if ($excecao -is [System.AggregateException]) {
            $achatada = $excecao.Flatten()
            if ($achatada.InnerExceptions.Count -gt 0) { $excecao = $achatada.InnerExceptions[0] }
        }
        $message = $excecao.Message
        if ($excecao.InnerException) { $message = "$message - $($excecao.InnerException.Message)" }
        $results += [ordered]@{
            id      = [string]$job.id
            ok      = $false
            error   = $message
            attempt = [int]$job.attempt
        }
    }
}

Write-Result @{ ok = $true; engine = $engineName; results = $results }
exit 0
