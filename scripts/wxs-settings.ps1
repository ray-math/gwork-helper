# WXSClient document classification. Only the editor's own form controls are used.
function Assert-WxsRequest($Request) {
    $fields=$Request.PSObject.Properties.Name
    if ('taskCard' -in $fields -and ($Request.taskCard -isnot [string] -or
        !$Request.taskCard.Trim() -or $Request.taskCard.Trim() -cne $Request.taskCard -or
        $Request.taskCard.Length -gt 220 -or $Request.taskCard -match '[\x00-\x1f]')) {
        throw 'INVALID_TASK_CARD'
    }
    if ('attachmentDisclosure' -in $fields) {
        if ($Request.attachmentDisclosure -isnot [array] -or 'disclosure' -notin $fields) { throw 'INVALID_ATTACHMENT_DISCLOSURE' }
        foreach ($mode in $Request.attachmentDisclosure) {
            if ($mode -isnot [string] -or $mode -notin '공개','비공개') { throw 'INVALID_ATTACHMENT_DISCLOSURE' }
        }
    }
    if ('disclosure' -notin $fields -and 'nonDisclosureReasons' -notin $fields) { return }
    $numbers=$Request.nonDisclosureReasons
    if ($Request.disclosure -isnot [string] -or $Request.disclosure -notin '공개','부분공개','비공개' -or
        $numbers -isnot [array] -or (($Request.disclosure -eq '공개') -ne ($numbers.Count -eq 0))) {
        throw 'INVALID_DISCLOSURE'
    }
    $seen=@{}
    foreach ($number in $numbers) {
        if (($number -isnot [int] -and $number -isnot [long]) -or $number -lt 1 -or
            $number -gt 8 -or $seen.ContainsKey([int]$number)) { throw 'INVALID_DISCLOSURE' }
        $seen[[int]$number]=$true
    }
}

function Assert-WxsFileModes($Request,$Observed) {
    if ('attachmentDisclosure' -in $Request.PSObject.Properties.Name -and
        ($Observed.attachmentDisclosure -isnot [array] -or
         ($Request.attachmentDisclosure -join ',') -cne ($Observed.attachmentDisclosure -join ','))) {
        throw 'ATTACHMENT_DISCLOSURE_MISMATCH'
    }
}

function Assert-WxsSettings($Request,$Observed) {
    Assert-WxsFileModes $Request $Observed
    Assert-WxsRequest $Request
    if ($Request.taskCard -and $Request.taskCard -cne $Observed.taskCard) { throw 'TASK_CARD_MISMATCH' }
    if (!$Request.disclosure) { return }
    if ($Request.disclosure -cne $Observed.disclosure -or
        ($Observed.nonDisclosureReasons -join ',') -ne (($Request.nonDisclosureReasons | Sort-Object) -join ',')) {
        throw 'DISCLOSURE_MISMATCH'
    }
    Assert-WxsAttachmentMode $Request.disclosure $Observed.attachmentDisclosure
}

function Assert-WxsAttachmentMode($Mode,$Files) {
    if (($Mode -eq '공개' -and '비공개' -in $Files) -or
        ($Mode -eq '비공개' -and '공개' -in $Files) -or
        ($Mode -eq '부분공개' -and '비공개' -notin $Files)) {
        throw 'ATTACHMENT_DISCLOSURE_MISMATCH'
    }
}

function Get-WxsDisclosureControls($Page) {
    $modes=[ordered]@{}
    $grounds=@{}
    $labels=@{}
    foreach ($label in $Page.getElementsByTagName('label')) {
        if ($label.htmlFor -match '^(othbcLmtt[1-3]|othbcAt[1-8])$' -and $label.offsetWidth) {
            if ($labels.ContainsKey($label.htmlFor)) { throw 'AMBIGUOUS_DISCLOSURE_LABEL' }
            $labels[$label.htmlFor]=$label.innerText.Trim()
        }
    }
    $names='공개','부분공개','비공개'
    foreach ($i in 1..3) {
        $key="othbcLmtt$i"
        $control=$Page.getElementById($key)
        if ($control.type -ne 'radio' -or $control.name -ne 'othbcLmtt' -or $labels[$key] -ne $names[$i-1]) {
            throw 'DISCLOSURE_CONTROLS_UNCONFIRMED'
        }
        $modes[$names[$i-1]]=$control
    }
    foreach ($i in 1..8) {
        $key="othbcAt$i"
        $control=$Page.getElementById($key)
        if ($control.type -ne 'checkbox' -or $control.name -ne 'othbcAt' -or
            ($control.parentElement.offsetWidth -and $labels[$key] -ne "${i}호")) {
            throw 'DISCLOSURE_GROUNDS_UNCONFIRMED'
        }
        $grounds[$i]=$control
    }
    @{Modes=$modes; Grounds=$grounds}
}

function Read-WxsSettings($Page) {
    $controls=Get-WxsDisclosureControls $Page
    $mode=Get-One @($controls.Modes.Keys | Where-Object { $controls.Modes[$_].checked })
    $reasons=@(1..8 | Where-Object { $controls.Grounds[$_].checked })
    $files=@()
    $count=Get-FileCount $Page
    if ($count) {
        $box=$Page.getElementById('HSFileBox')
        foreach ($inputControl in $box.getElementsByTagName('input')) {
            if ($inputControl.type -eq 'radio' -and $inputControl.checked -and $inputControl.className -match '\bothbcRadio\b') {
                $label=$inputControl.parentElement.innerText.Trim()
                if ($label -notin '공개','비공개') { throw 'UNKNOWN_ATTACHMENT_DISCLOSURE' }
                $files+=$label
            }
        }
        if ($files.Count -ne $count) { throw 'ATTACHMENT_DISCLOSURE_UNCONFIRMED' }
    }
    $cardBox=$Page.getElementById('referTaskTable')
    if (!$cardBox) { throw 'CARD_CONTAINER_MISSING' }
    $cardNames=@($cardBox.getElementsByTagName('span') | Where-Object { $_.id -eq 'taskInfo' -and $_.offsetWidth })
    if ($cardNames.Count -gt 1) { throw 'MULTIPLE_TASK_CARDS' }
    $card=$null
    if ($cardNames.Count) { $card=$cardNames[0].innerText.Trim() -replace '\s+',' ' }
    [pscustomobject]@{
        taskCard=$card
        disclosure=$mode
        nonDisclosureReasons=$reasons
        reasonsMissing=($mode -ne '공개' -and !$reasons.Count)
        attachmentDisclosure=$files
    }
}

function Set-WxsDisclosure($Page,$Request) {
    Assert-WxsRequest $Request
    if (!$Request.disclosure) { throw 'DISCLOSURE_REQUIRED' }
    $before=Read-WxsSettings $Page
    if ($Request.taskCard -and $before.taskCard -cne $Request.taskCard) { throw 'TASK_CARD_MISMATCH' }
    Assert-WxsFileModes $Request $before
    Assert-WxsAttachmentMode $Request.disclosure $before.attachmentDisclosure
    $controls=Get-WxsDisclosureControls $Page
    $mode=$controls.Modes[$Request.disclosure]
    if (!$mode.checked) {
        if ($mode.disabled) { throw 'DISCLOSURE_DISABLED' }
        $mode.click()
        $controls=Get-WxsDisclosureControls $Page
        if (!$controls.Modes[$Request.disclosure].checked) { throw 'DISCLOSURE_NOT_APPLIED' }
    }
    # Add requested grounds first, then remove obsolete checks.
    foreach ($wanted in $true,$false) {
        foreach ($i in 1..8) {
            $check=$controls.Grounds[$i]
            if (($i -in $Request.nonDisclosureReasons) -ne $wanted -or $check.checked -eq $wanted) { continue }
            if ($check.disabled -or !$check.parentElement.offsetWidth) { throw 'DISCLOSURE_GROUND_DISABLED' }
            $check.click()
            if ($check.checked -ne $wanted) { throw 'DISCLOSURE_GROUND_NOT_APPLIED' }
        }
    }
    $actual=Read-WxsSettings $Page
    if (($actual.attachmentDisclosure -join ',') -cne ($before.attachmentDisclosure -join ',')) {
        throw 'ATTACHMENT_DISCLOSURE_CHANGED'
    }
    Assert-WxsSettings $Request $actual
    $actual
}

function Invoke-WxsPickerControl($Picker,$Target) {
    if (!$Target.offsetWidth -or $Target.disabled) { throw 'CARD_CONTROL_UNAVAILABLE' }
    foreach ($kind in 'mousedown','mouseup') {
        $eventObject=$Picker.createEvent('MouseEvents')
        $eventObject.initMouseEvent($kind,$true,$true,$Picker.parentWindow,1,0,0,0,0,$false,$false,$false,$false,0,$Target)
        [void]$Target.dispatchEvent($eventObject)
    }
}

function Select-WxsTaskCard($Picker,[string]$Card) {
    $prefix='mainframe.QuickViewFrame.form.Tab00.Tabpage1.form.'
    $grid=$Picker.getElementById($prefix+'divTkcrd.form.grdAList.body')
    if (!$grid.offsetWidth -or !$Card) { throw 'CARD_LIST_UNAVAILABLE' }
    $available=@($grid.getElementsByTagName('div') | Where-Object {
        $_.offsetWidth -and $_.id -match '\.gridrow_\d+$' -and ($_.innerText.Trim() -replace '\s+',' ') -ceq $Card
    })
    if ($available.Count -ne 1) { throw 'CARD_NOT_UNIQUE_IN_VISIBLE_LIST' }
    $row=$available[0]
    $index=($row.id -split 'gridrow_')[-1]
    $cell=$Picker.getElementById($row.id+'.cell_'+$index+'_0')
    $imageId=$cell.id+'.cellimage:image'
    $image=$Picker.getElementById($imageId)
    if ($image.src -match '/rdo_WF_ItemN\.png$') { Invoke-WxsPickerControl $Picker $image }
    $image=$Picker.getElementById($imageId)
    if ($image.src -notmatch '/rdo_WF_ItemS\.png$' -or ($row.innerText.Trim() -replace '\s+',' ') -cne $Card) {
        throw 'CARD_SELECTION_UNVERIFIED'
    }
    $ok=$Picker.getElementById($prefix+'divAuth.form.btnAuthC01:icontext')
    if ($ok.innerText -cne '확인') { throw 'CARD_CONFIRM_UNAVAILABLE' }
    Invoke-WxsPickerControl $Picker $ok
}
