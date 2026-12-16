# Per-installation control hints. This module reads controls but never clicks them.
$script:WxsLocatorRoot = if ($PSScriptRoot) { Split-Path -Parent $PSScriptRoot } else { (Get-Location).Path }
$script:WxsLocatorCache = Join-Path $script:WxsLocatorRoot 'private\wxs-controls'

function Test-WxsControl($element, $caption, $kind) {
    if (!$element -or $element.disabled -or $element.getAttribute('aria-disabled') -eq 'true') { return $false }
    if ($kind -eq 'Link') {
        return ($element.tagName -eq 'A' -and $element.offsetWidth -gt 0 -and
            ([string]$element.innerText).Trim() -ceq $caption)
    }
    # The checkbox itself may be zero-width when styled. Check the visible cell.
    if ($element.tagName -ne 'INPUT' -or $element.type -ne 'checkbox' -or $caption -cne '자동발송') { return $false }
    $cell = $element.parentElement
    while ($cell -and $cell.tagName -ne 'TD') { $cell = $cell.parentElement }
    if (!$cell -or !$cell.offsetWidth -or ($cell.innerText -replace '\s+', '') -cne '대외시행자동발송') { return $false }
    return (@($cell.getElementsByTagName('input') | Where-Object { $_.type -eq 'checkbox' }).Count -eq 1)
}

function Get-WxsControl($doc, [string]$id, [string]$caption, [ValidateSet('Link','AutoSend')]$kind) {
    if ($id -cnotmatch '^[a-zA-Z][a-zA-Z0-9_-]{0,63}$' -or !$caption.Trim()) { return $null }
    $node = $doc.getElementById($id)
    if ($node -and $node.id -ceq $id -and (Test-WxsControl $node $caption $kind)) { return $node }

    $path = Join-Path $script:WxsLocatorCache "$kind-$id.txt"
    $hint = $null
    try { if ([IO.File]::Exists($path)) { $hint = [IO.File]::ReadAllText($path) } } catch {}
    if ($hint -cmatch '^[a-zA-Z][a-zA-Z0-9_-]{0,63}$') {
        $node = $doc.getElementById($hint)
        if ($node -and $node.id -ceq $hint -and (Test-WxsControl $node $caption $kind)) { return $node }
    }

    $tag = if ($kind -eq 'Link') { 'a' } else { 'input' }
    $found = $null
    foreach ($item in $doc.getElementsByTagName($tag)) {
        if (!(Test-WxsControl $item $caption $kind)) { continue }
        if ($found) { return $null }
        $found = $item
    }
    if (!$found) { return $null }
    # Only short, static-looking control identifiers can be learned. No labels or values.
    $newId = [string]$found.id
    if ($newId -cne $id -and $newId -cmatch '^[A-Za-z][A-Za-z0-9_-]{0,63}$' -and $newId -notmatch '\d{5}') {
        try {
            [void][IO.Directory]::CreateDirectory($script:WxsLocatorCache)
            [IO.File]::WriteAllText($path, $newId)
        } catch {} # No write permission still allows exact on-demand lookup.
    }
    return $found
}
