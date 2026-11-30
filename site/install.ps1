# DSH 随行 — install the dsh-suixing plugin into the DSH desktop profile on Windows.
#
#   irm https://www.niuwancheng.cn/dsh/install.ps1 | iex
#
# Same steps as install.sh: download the plugin to ~\.dsh\plugins\dsh-suixing, add it to
# ~\.dsh\profiles\desktop\package.json (after a backup), and link it with pnpm when there is one.
# Works with Windows PowerShell 5.1 and PowerShell 7.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  $base = if ($env:DSH_MOBILE_BASE) { $env:DSH_MOBILE_BASE } else { 'https://www.niuwancheng.cn/dsh' }
  $userHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
  $dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $userHome '.dsh' }
  $profileName = if ($env:DSH_PROFILE) { $env:DSH_PROFILE } else { 'desktop' }
  $profileDir = Join-Path (Join-Path $dshHome 'profiles') $profileName
  $pkgFile = Join-Path $profileDir 'package.json'
  $plugins = Join-Path $dshHome 'plugins'
  $target = Join-Path $plugins 'dsh-suixing'
  $old = Join-Path $plugins 'dsh-mobile-bridge'

  if (-not (Test-Path $pkgFile)) { throw "没有找到 DSH 配置 $pkgFile。请先安装并打开一次 DSH 桌面版。" }
  if (-not (Get-Command tar -ErrorAction SilentlyContinue)) { throw '没有找到 tar。需要 Windows 10 1803 或更高版本。' }
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  Write-Host '下载插件…'
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('dsh-suixing-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $tgz = Join-Path $tmp 'plugin.tgz'
    Invoke-WebRequest -UseBasicParsing -Uri "$base/download/dsh-suixing.tgz" -OutFile $tgz
    tar -xzf $tgz -C $tmp
    if ($LASTEXITCODE -ne 0) { throw '插件包解压失败。' }
    $new = Join-Path $tmp 'package'
    if (-not (Test-Path (Join-Path (Join-Path $new 'dist') 'index.js'))) { throw '插件包内容不完整。' }
    New-Item -ItemType Directory -Force -Path $plugins | Out-Null
    if (Test-Path $target) { Remove-Item -Recurse -Force $target }
    Copy-Item -Recurse $new $target

    Write-Host "加入 DSH 配置（$profileName）…"
    $utf8 = New-Object Text.UTF8Encoding $false
    $stamp = Get-Date -Format 'yyyyMMddHHmmss'
    Copy-Item $pkgFile "$pkgFile.bak-dsh-mobile-$stamp"
    $pkg = [IO.File]::ReadAllText($pkgFile, $utf8) | ConvertFrom-Json
    function Ensure($o, $name, $value) {
      if (-not $o.PSObject.Properties[$name]) { $o | Add-Member -NotePropertyName $name -NotePropertyValue $value }
      $o.$name
    }
    $deps = Ensure $pkg 'dependencies' ([pscustomobject]@{})
    $dsh = Ensure $pkg 'dsh' ([pscustomobject]@{})
    $prof = Ensure $dsh 'profile' ([pscustomobject]@{})
    $bundles = @()
    if ($prof.PSObject.Properties['bundles']) { $bundles = @($prof.bundles) }
    # Its name before 0.4; an npm package of that name belongs to someone else and is left alone.
    $ours = $deps.PSObject.Properties['dsh-mobile-bridge'] -and $deps.'dsh-mobile-bridge' -match '^link:.*[\\/]plugins[\\/]dsh-mobile-bridge$'
    if ($ours) {
      $deps.PSObject.Properties.Remove('dsh-mobile-bridge')
      $bundles = @($bundles | Where-Object { $_ -ne 'dsh-mobile-bridge' })
    }
    $deps | Add-Member -Force -NotePropertyName 'dsh-suixing' -NotePropertyValue ('link:' + $target.Replace('\', '/'))
    if ($bundles -notcontains 'dsh-suixing') { $bundles += 'dsh-suixing' }
    $prof | Add-Member -Force -NotePropertyName 'bundles' -NotePropertyValue ([object[]]$bundles)
    [IO.File]::WriteAllText($pkgFile, (($pkg | ConvertTo-Json -Depth 50) + "`n"), $utf8)
    if ($ours -and (Test-Path $old)) { Remove-Item -Recurse -Force $old }

    if (Get-Command pnpm -ErrorAction SilentlyContinue) {
      Write-Host '安装依赖链接…'
      Push-Location $profileDir
      try { pnpm install --silent } finally { Pop-Location }
      if ($LASTEXITCODE -ne 0) { throw "pnpm install 失败，原配置备份在 $pkgFile.bak-dsh-mobile-$stamp" }
    } else {
      Write-Host '没有找到 pnpm；DSH 重启时会自行安装。'
    }
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }

  # the plugin defaults to the official server; any other one is named when pairing
  $relay = if ($base -like '*.niuwancheng.cn/dsh') { '' } else { " $base/" }
  Write-Host ''
  Write-Host '已安装 DSH 随行插件。'
  Write-Host '1. 重启 DSH 桌面版。'
  Write-Host "2. 在手机上打开 $base/ ，登录后点「添加电脑」获取配对码（以前配对过的不用再配对）。"
  Write-Host "3. 在任意 DSH 会话里发送：/mobile pair <配对码>$relay"
}
