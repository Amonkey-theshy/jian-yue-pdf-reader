# 简阅 PDF 阅读器

## Windows 应用

双击 `简阅PDF阅读器-1.0.0.exe` 启动，无需安装、Python 或浏览器。应用首次启动会解压运行环境，稍等片刻即可。

- 点击「打开 PDF」或按 Ctrl+O 使用系统文件选择窗口。
- 支持把 PDF 拖入窗口，或拖到应用图标上打开。
- Ctrl+D 添加 / 移除书签，左右方向键翻页，F11 全屏。
- 退出时自动保存；下次启动恢复最近文档、页码、页内位置、缩放和书签。
- 数据保存在 `%APPDATA%\JianYuePDFReader`，移动应用 EXE 不会丢失记录。
- 桌面应用使用自己的阅读记录，网页版已有的记录不会自动导入。

源码运行（Node.js 22 或以上版本）：

```powershell
npm ci
npm start
```

构建 Windows 64 位免安装 EXE：

```powershell
npm run build
```

产物位于 `dist/简阅PDF阅读器-1.0.0.exe`。首次安装依赖和打包时需要联网下载 Electron 和构建工具；应用使用时完全离线。

## 网页版

双击 `index.html` 即可使用，文件夹内的 `vendor` 目录需要保留。PDF 引擎、中文 CMap 和标准字体已全部放在本地，无需联网。

- 打开或拖入 PDF，使用上一页/下一页、页码框或左右方向键翻页。
- 点击 ☆ 或书签栏的 ＋ 为当前页添加书签。
- 自动记住每份文件的页码、页内滚动位置、缩放和书签；下次启动恢复最近阅读的文件。
- 状态保存在当前浏览器本地，更换浏览器或清理站点数据后不会保留。
- 自动兼容 S22PDF 早期方正文档中误标为 WinAnsi 的 GB2312 中文字体；仅调整阅读器中的副本，不改动原文件。
- 按页渲染，避免长书一次生成全部页面而占用大量内存。

若需要通过本地服务器打开：

```powershell
python -m http.server 8080 --bind 127.0.0.1
```

访问 http://127.0.0.1:8080，并持续使用同一地址来保留阅读记录。

## 验证

已对 352 页早期 S22PDF 中文文档检查文字解码，并在桌面应用中确认正文显示、书签保存和退出后恢复页码。测试 PDF 和个人阅读数据不包含在本仓库。

可对本地 PDF 执行解码检查：

```powershell
node scripts/verify-pdf.cjs "你的文件.pdf"
```

## 第三方组件

- PDF.js 3.11.174（Apache-2.0），见 vendor/PDFJS-LICENSE.txt
- pdf-lib 1.17.1（MIT），见 vendor/PDFLIB-LICENSE.txt
- 字体授权文件随 vendor/standard_fonts 一并保留。
