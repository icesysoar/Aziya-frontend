; installer.nsh —— electron-builder 的 NSIS 钩子（由 electron-builder.yml 的 `nsis.include` 指过来）。
; 为什么要有这一支：T-584 把节点包根放进**安装目录**（用户要的是"看得见、能直接丢包"），
; 而卸载和升级都逃不掉 `RMDir /r $INSTDIR`（升级 = 先静默跑旧卸载器，见 uninstaller.nsh）⇒
; 用户自己攒进去的包会跟着没。这里在删之前把它复制到安装目录**之外**，装完再补回来。
; 备份落点刻意在 $INSTDIR 之外：默认安装目录就是 `$LOCALAPPDATA\Programs\Aziya`，放进去等于跟它一起删。
; 三条边界：① 只复制、不删源；② 同名已存在就跳过（不覆盖不合并 —— 合并的歧义比留两份更糟）；
; ③ 任何一步失败都不拦安装/卸载（这一格坏不起，把人的卸载卡住更坏）。

!define AZIYA_PKG_BAK "$LOCALAPPDATA\Aziya-node-packages"

; ── 安装进度页左侧品牌栏（2026-12-17）─────────────────────────────────────
; 目标：只换"正在安装"那一页的左侧视觉，顶部图标/标题/安装逻辑/卸载/更新全不动。
; 载体不用 Electron（安装器弹出时 Electron 还没解包运行），用 NSIS 原生 Static 位图
; + SetWindowPos 把 MUI 原有控件右移。位图源就是仓库 dist-electron/public/logo.svg，
; 没有自绘插画。全部走像素坐标（不混 dialog units），任一环节取不到句柄就整段跳过，
; 绝不让皮肤把安装卡住 —— 与上面三条边界同一纪律。
;
; 时序：这段挂在 customInstall 里跑。installSection.nsh 的顺序是先 !include installer.nsh、
; 再 InitPluginsDir、复制文件、建快捷方式、最后才 !insertmacro customInstall —— 此时
; 进度页已显示、inner dialog 与控件都已创建（实测 GetDlgItem 1016/1004/1006/1027 全命中）。
;
; 自愈：MUI 换版本导致控件号/层级变了 ⇒ FindWindow 或 GetDlgItem 失败 ⇒ 静默跳过，
; 退回原版标准向导。NSIS 升级不会让安装失败，最坏只是皮肤失效。
!macro aziyaBrandInstallPage
  ; 只管带界面的安装，静默档(/S)没有向导，直接跳过
  ${IfNot} ${Silent}
    FindWindow $R1 "#32770" "" $HWNDPARENT
    ${If} $R1 != 0
      ; 先探进度条控件，确认取到的是 inner dialog 而不是外层向导
      GetDlgItem $R2 $R1 1004
      ${If} $R2 != 0
        InitPluginsDir
        SetOutPath "$PLUGINSDIR"
        File "${BUILD_RESOURCES_DIR}\brand-installer.bmp"

        ; SS_BITMAP(0xE) | WS_CHILD(0x40000000) | WS_VISIBLE(0x10000000)
        System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\brand-installer.bmp", i ${IMAGE_BITMAP}, i 0, i 0, i ${LR_LOADFROMFILE})p.r0'
        ${If} $0 != 0
          StrCpy $R3 $0
          ; 动态量客户区高度：位图高 228，控件按实际高度拉伸，适配不同 MUI 版本
          ; RECT 是 4×int，用 System::Alloc 拿一块内存，用完 System::Free
          System::Alloc 16
          Pop $R9
          ${If} $R9 != 0
            System::Call 'user32::GetClientRect(p $R1, p $R9)'
            System::Call '*$R9(i.r6, i.r4, i, i)'
            System::Free $R9
          ${Else}
            StrCpy $R4 228
          ${EndIf}
          System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i 0, i 0, i 110, i $R4, p $R1, i 0, p 0, p 0)p.r0'
          ${If} $0 != 0
            System::Call 'user32::SendMessage(p $0, i ${STM_SETIMAGE}, i ${IMAGE_BITMAP}, p $R3)'
          ${EndIf}

          ; MUI 原控件右移 110px（原始坐标 + 110）
          GetDlgItem $R2 $R1 1016
          System::Call 'user32::SetWindowPos(p $R2, p 0, i 215, i 8, i 150, i 120, i 0x0004)'
          GetDlgItem $R2 $R1 1004
          System::Call 'user32::SetWindowPos(p $R2, p 0, i 215, i 135, i 150, i 12, i 0x0004)'
          GetDlgItem $R2 $R1 1006
          System::Call 'user32::SetWindowPos(p $R2, p 0, i 215, i 150, i 150, i 18, i 0x0004)'
          GetDlgItem $R2 $R1 1027
          System::Call 'user32::SetWindowPos(p $R2, p 0, i 112, i 42, i 90, i 23, i 0x0004)'
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; ── 首启体检（用户 2026-10-21 点头的 A 案）────────────────────────────────
; 本机实测（T-612 那轮四格矩阵）：exe 路径含非 ASCII × Chromium 沙盒开 ⇒ 主进程在跑进 JS **之前**
; 就秒退 0x80000003、一个字都不吐 ⇒ 应用自己出不了声，唯一能在崩之前动手的就是安装器这一格。
; 这里刻意不去猜"哪个字符是中文"（NSIS 判码点没有干净写法，findstr / PowerShell 都有引号与编码坑），
; 而是**直接量结果**：让装好的 exe 跑一次 `--self-check`（判据 `src/electron/shared/self-check.ts`，
; 那一格在 main.ts 最顶上：落一个哨兵文件就退出，不开窗、不起后端、不播种）。
; 两轮：沙盒档不通 ⇒ 再带 `--no-sandbox` 试一次；第二次通了才改快捷方式并出声说明，
; 两轮都不通就什么都不改（不假装修好了，也不白关沙盒）。升级也跑 —— 系统更新把内存完整性
; 打开之后，重装一次就能自愈；健康那一档只多等 ~1-2 秒。
!define AZIYA_SC_FILE "$PLUGINSDIR\aziya-selfcheck.ok"
!define AZIYA_SC_UD "$PLUGINSDIR\aziya-selfcheck-ud"

; 探一次，结果放 $R2（"ok" / "bad"）。宏会被插两遍 ⇒ 标签名带前缀，否则 NSIS 报重复标签。
!macro aziyaProbe extraArgs prefix
  Delete "${AZIYA_SC_FILE}"
  CreateDirectory "${AZIYA_SC_UD}"
  Exec '"$appExe" "--self-check" "--self-check-out=${AZIYA_SC_FILE}" "--user-data-dir=${AZIYA_SC_UD}" ${extraArgs}'
  StrCpy $R2 "bad"
  StrCpy $R3 0
  ${prefix}_wait:
    Sleep 700
    IntOp $R3 $R3 + 1
    ${If} ${FileExists} "${AZIYA_SC_FILE}"
      StrCpy $R2 "ok"
      Goto ${prefix}_end
    ${EndIf}
    ${If} $R3 >= 20
      Goto ${prefix}_end
    ${EndIf}
    Goto ${prefix}_wait
  ${prefix}_end:
!macroend

; 把两条快捷方式改成带 `--no-sandbox` 起（照抄模板那一行的参数形状：目标 / 参数 / 图标 / 说明），
; 再补回 AUMID —— 不然通知归属会掉。
!macro aziyaLinkNoSandbox link
  ${If} ${FileExists} "${link}"
    CreateShortCut "${link}" "$appExe" "--no-sandbox" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "${link}" "${APP_ID}"
  ${EndIf}
!macroend


; 卸载/升级前：把 node-packages 下每一枚包目录复制进备份（备份里已有同名的就不动）。
; 只认目录 —— 一枚包就是一个目录（index.mjs + package.json），散文件不是包，读盘那侧也不认它。
; ⚠ CopyFiles 给的是**目录**时，语义是"把这个文件夹整个放进目标里"：
;   `CopyFiles "$INSTDIR\node-packages\assistant" "$BAK\assistant"` 落出来是
;   `$BAK\assistant\assistant\index.mjs` —— 多套一层。2026-10-21 装机实测正是这一格：
;   升级后每一枚包都在 `node-packages\<slug>\<slug>\` 里，扫盘认不出入口 ⇒ 0 枚可装载。
;   所以两处都改成**复制目录内容**（源带 `\*.*`），目标才是那一层本身。
!macro customUnInstall
  ${If} ${FileExists} "$INSTDIR\node-packages\*.*"
    FindFirst $R8 $R9 "$INSTDIR\node-packages\*.*"
    aziya_bak_loop:
      StrCmp $R9 "" aziya_bak_done
      IfFileExists "$INSTDIR\node-packages\$R9\*.*" aziya_bak_dir aziya_bak_next
      aziya_bak_dir:
        ${IfNot} ${FileExists} "${AZIYA_PKG_BAK}\$R9\*.*"
          CreateDirectory "${AZIYA_PKG_BAK}\$R9"
          CopyFiles /SILENT "$INSTDIR\node-packages\$R9\*.*" "${AZIYA_PKG_BAK}\$R9"
        ${EndIf}
      aziya_bak_next:
      FindNext $R8 $R9
      Goto aziya_bak_loop
    aziya_bak_done:
    FindClose $R8
  ${EndIf}
!macroend

; 装完（应用文件已落盘、app 还没首启）：**不再从备份回补任何包**（2026-11-05 第二次翻案）。
; 为什么要废掉回补：旧规则"用户那一份先占位就赢"配合首启播种的"只补少的"，等于每次升级都把
; **冻结在第一次卸载那天的旧出厂包**盖回装机根（本机实测：备份 10-21 冻结 ⇒ 11-05 重装依旧铺
; 10-20 的包，把当天修好的状态整个踩回去 ——「每次修完下次又坏」的最终机制就是它）。
; 新分工：① 出厂包由首启播种从 resources/system 铺新版（种子自愈）；
;         ② 用户自制包由启动侧 mergeUpgradeBackup（seed-workspace.ts）从这份备份**按名册找回**
;            —— 名册（resources/system/node-packages）里有的 slug 一律吃新出厂件，
;            名册外的才认作用户自制搬回装机根；备份本体永远不删（保命网）。
!macro customInstall

  ; 安装页左侧品牌栏（失败即跳过，不影响安装本体）
  !insertmacro aziyaBrandInstallPage

  ; 体检（放在包恢复之后：这一段坏不起，前面任何一步没成也不该被它挡住）
  !insertmacro aziyaProbe "" aziya_sc1
  ${If} $R2 == "bad"
    !insertmacro aziyaProbe "--no-sandbox" aziya_sc2
    ${If} $R2 == "ok"
      !insertmacro aziyaLinkNoSandbox "$newStartMenuLink"
      !insertmacro aziyaLinkNoSandbox "$newDesktopLink"
      MessageBox MB_OK|MB_ICONINFORMATION "这一版在沙盒档下没能启动（本机实测：安装路径含非 ASCII 时 Chromium 沙盒初始化会秒退，不报错）。$\r$\n$\r$\n已把快捷方式改成以 --no-sandbox 启动：功能一样，只是渲染进程少一层隔离。$\r$\n想回到沙盒档：重装时把安装路径换成纯英文（例如 D:\Aziya）。"
    ${Else}
      DetailPrint "Aziya 自检两轮都没起来（沙盒档与 --no-sandbox 都不行）⇒ 快捷方式原样不动，请看安装日志"
    ${EndIf}
  ${EndIf}
  Delete "${AZIYA_SC_FILE}"
  RMDir /r "${AZIYA_SC_UD}"
!macroend
