# Only public certificate files are examined. The portal verifies the identity at login.
function Read-GworkNameElement([byte[]]$Data,[int]$Start,[int]$End) {
    if ($Start + 2 -gt $End) { throw 'INVALID_CERT_NAME' }
    $tag = $Data[$Start]
    $size = [int]$Data[$Start+1]
    $pos = $Start + 2
    if ($size -ge 128) {
        $n = $size - 128
        if ($n -notin 1,2 -or $pos + $n -gt $End) { throw 'INVALID_CERT_NAME' }
        $size = 0
        for ($i=0; $i -lt $n; $i++) { $size = $size * 256 + $Data[$pos]; $pos++ }
    }
    if ($pos + $size -gt $End) { throw 'INVALID_CERT_NAME' }
    [pscustomobject]@{Tag=$tag; Start=$pos; End=$pos+$size}
}

function Get-GworkCommonName([byte[]]$Data) {
    # Read the actual CN (2.5.4.3), never a fallback organization or a filename.
    $seq = Read-GworkNameElement $Data 0 $Data.Length
    if ($seq.Tag -ne 48 -or $seq.End -ne $Data.Length) { throw 'INVALID_CERT_NAME' }
    $owner = $null
    for ($p=$seq.Start; $p -lt $seq.End; $p=$set.End) {
        $set = Read-GworkNameElement $Data $p $seq.End
        if ($set.Tag -ne 49) { throw 'INVALID_CERT_NAME' }
        for ($q=$set.Start; $q -lt $set.End; $q=$attr.End) {
            $attr = Read-GworkNameElement $Data $q $set.End
            if ($attr.Tag -ne 48) { throw 'INVALID_CERT_NAME' }
            $oid = Read-GworkNameElement $Data $attr.Start $attr.End
            if ($oid.Tag -ne 6 -or $oid.End-$oid.Start -ne 3 -or
                [BitConverter]::ToString($Data,$oid.Start,3) -ne '55-04-03') { continue }
            if ($owner) { throw '인증서에 성명이 여러 개 있습니다.' }
            $value = Read-GworkNameElement $Data $oid.End $attr.End
            if ($value.End -ne $attr.End) { throw 'INVALID_CERT_NAME' }
            # Old TeletexString / PrintableString values may contain Korean CP949 bytes.
            $pages = switch ($value.Tag) {
                30 { 1201 }
                28 { 12001 }
                {$_ -in 12,19,20,22} { 65001; 949 }
                default { throw 'INVALID_CERT_NAME' }
            }
            foreach ($page in $pages) {
                try {
                    $codec = [Text.Encoding]::GetEncoding($page,[Text.EncoderFallback]::ExceptionFallback,[Text.DecoderFallback]::ExceptionFallback)
                    $name = $codec.GetString($Data,$value.Start,($value.End-$value.Start)).Normalize().Trim()
                } catch { continue }
                if ($name -match '^([가-힣]{2,8})(?:[ _-]?[0-9]+| *\([0-9]+\))?$') {
                    $owner = $Matches[1]
                    break
                }
            }
            if (!$owner) { return }
        }
    }
    return $owner
}

# Some GPKI subjects use an opaque CN. Only read the name in the Korean
# IdentifyData otherName (1.2.410.200004.10.1.1), never its identifier fields.
function Get-GworkAlternativeName([byte[]]$Data) {
    $seq = Read-GworkNameElement $Data 0 $Data.Length
    if ($seq.Tag -ne 48 -or $seq.End -ne $Data.Length) { throw 'INVALID_SAN' }
    $candidate = $null
    for ($i=$seq.Start; $i -lt $seq.End; $i=$entry.End) {
        $entry = Read-GworkNameElement $Data $i $seq.End
        if ($entry.Tag -ne 160) { continue }
        $oid = Read-GworkNameElement $Data $entry.Start $entry.End
        if ($oid.Tag -ne 6 -or $oid.End-$oid.Start -ne 9 -or
            [BitConverter]::ToString($Data,$oid.Start,9) -ne '2A-83-1A-8C-9A-44-0A-01-01') { continue }
        $wrapper = Read-GworkNameElement $Data $oid.End $entry.End
        $identity = Read-GworkNameElement $Data $wrapper.Start $wrapper.End
        $value = Read-GworkNameElement $Data $identity.Start $identity.End
        if ($candidate -or $wrapper.Tag -ne 160 -or $wrapper.End -ne $entry.End -or
            $identity.Tag -ne 48 -or $identity.End -ne $wrapper.End -or $value.Tag -ne 12) { throw 'INVALID_SAN' }
        $candidate = [Text.UTF8Encoding]::new($false,$true).GetString($Data,$value.Start,($value.End-$value.Start)).Normalize().Trim()
        if ($candidate -notmatch '^[가-힣]{2,8}$') { throw 'INVALID_SAN_NAME' }
    }
    return $candidate
}

function Get-GworkCertificate([string]$File) {
    $item = Get-Item -LiteralPath $File -ErrorAction Stop
    if ($item -isnot [IO.FileInfo] -or $item.Extension -notin '.cer','.crt','.der' -or
        $item.BaseName -match '(_env|_enc|kmCert)$' -or $item.Length -gt 65536 -or
        $item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw '서명용 공개 인증서 파일을 선택하세요.'
    }
    $bytes = [IO.File]::ReadAllBytes($item.FullName)
    if ([Security.Cryptography.X509Certificates.X509Certificate2]::GetCertContentType($bytes) -ne 'Cert') {
        throw '공개 인증서 한 개를 선택하세요.'
    }
    $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes)
    try {
        $now = Get-Date
        if ($cert.NotBefore -gt $now -or $cert.NotAfter -le $now) { throw '인증서 유효기간을 확인하세요.' }
        foreach ($ext in $cert.Extensions) {
            if (($ext.Oid.Value -eq '2.5.29.19' -and $ext.CertificateAuthority) -or
                ($ext.Oid.Value -eq '2.5.29.15' -and !([int]$ext.KeyUsages -band 192))) {
                throw '개인용 서명 인증서를 선택하세요.'
            }
        }
        $person = Get-GworkCommonName $cert.SubjectName.RawData
        foreach ($ext in $cert.Extensions) {
            if ($ext.Oid.Value -ne '2.5.29.17') { continue }
            $alt = Get-GworkAlternativeName $ext.RawData
            if ($alt -and $person -and $person -cne $alt) { throw '인증서 성명이 일치하지 않습니다.' }
            if ($alt) { $person = $alt }
        }
        if (!$person) { throw '개인용 서명 인증서를 선택하세요.' }
        $cn=$cert.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false).Normalize().Trim()
        if($cn -cnotmatch "^(?:[0-9]+[ _-]?)?$person(?:[ _-]?[0-9]+| *\([0-9]+\))?$"){$cn=$null}
        [pscustomobject]@{Owner=$person;DisplayName=$cn;File=$item.FullName;Id=$cert.Thumbprint;Expires=$cert.NotAfter.ToString('yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture);Label=('{0}   ·   서명용   ·   만료 {1:yyyy.MM.dd}   ·   {2}' -f $person,$cert.NotAfter,$cert.Thumbprint.Substring(0,6))}
    } finally { $cert.Dispose() }
}

function Get-NeisCertificateOwner([string]$File) {
    (Get-GworkCertificate $File).Owner
}

function Get-GworkCertificateFolders {
    $primary = Get-PSDrive -Name C -PSProvider FileSystem -ErrorAction SilentlyContinue
    foreach ($base in @($primary.Root,"$env:SystemDrive\",$env:LOCALAPPDATA,$env:APPDATA,$env:USERPROFILE)) {
        if ($base -match '^[a-z]:\\') { Join-Path $base 'GPKI\Certificate\Class2' }
    }
}

function Get-GworkCertificates([string[]]$Directories) {
    if (!$PSBoundParameters.ContainsKey('Directories')) {
        $Directories = @(Get-GworkCertificateFolders)
    }
    $seen = @{}
    foreach ($dir in ($Directories | Select-Object -Unique)) {
        if (!$dir -or ![IO.Directory]::Exists($dir)) { continue }
        foreach ($entry in Get-ChildItem -LiteralPath $dir -File -Force -ErrorAction SilentlyContinue) {
            if ($entry.Name -notmatch '(?:_sig|^signCert)\.(?:cer|crt|der)$') { continue }
            try {
                $c = Get-GworkCertificate $entry.FullName
                if (!$seen[$c.Id]) { $seen[$c.Id]=$true; $c }
            } catch { continue }
        }
    }
}
