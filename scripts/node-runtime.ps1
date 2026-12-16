# Resolve a native Node executable without depending on the helper folder name.
function Resolve-NeisNode {
    if ($env:NEIS_NODE_EXE) {
        if (-not (Test-Path -LiteralPath $env:NEIS_NODE_EXE -PathType Leaf)) {
            throw 'NEIS_NODE_EXE does not point to a Node executable.'
        }
        return (Get-Item -LiteralPath $env:NEIS_NODE_EXE).FullName
    }
    # File version avoids launching an extra process on every lookup.
    $nodeCommand = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
    $minimum = [version]'22.13.0'
    if ($nodeCommand -and $nodeCommand.Version -ge $minimum) { return $nodeCommand.Source }
    if ($nodeCommand) {
        foreach ($cmd in Get-Command node.exe -All -CommandType Application -ErrorAction SilentlyContinue) {
            if ($cmd.Version -ge $minimum) { return $cmd.Source }
        }
    }
    $bundledNode = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
    if ([IO.File]::Exists($bundledNode) -and (Get-Command $bundledNode -CommandType Application).Version -ge $minimum) { return $bundledNode }
    # A running chat client may predate a per-user Node installation.
    foreach ($dir in ([Environment]::GetEnvironmentVariable('Path','User') -split ';')) {
        if ($dir -match '^[a-z]:\\') {
            $candidate = Join-Path $dir 'node.exe'
            if ([IO.File]::Exists($candidate) -and (Get-Command $candidate -CommandType Application).Version -ge $minimum) { return $candidate }
        }
    }
    if ($nodeCommand) { return $nodeCommand.Source }
    throw 'Node.js를 찾지 못했습니다. Gwork 설치를 다시 실행하세요.'
}
