# Parm OS

*An English version of this README is included in the second half of this document.*

Parm OSは、ブラウザで動くPalm OS 3.5互換の環境です。Palm OSのROMは不要です。Palm IIIc上で動作するPalm OS3.5相当の機能を目指しています。

## すぐ試す

公開ページ: <https://tatsushi.com/parmos/>

## 特長

- Palm IIIc相当（160×160カラー、Palm OS 3.5）をソフトウェアレベルで再現
- Palm OSのROMは不要で、すぐに利用することができます。
- 単一HTMLで動作するため、PC、スマホなどに保存しても動作します。
- 国際化に対応しています。現在、英語、日本語、ドイツ語、イタリア語、フランス語、スペイン語に対応しています。
- APIレベルでの互換性確保を目指していますが、互換性は発展途上です。

## 使い方

 <https://tatsushi.com/parmos/> にアクセスすることですぐに利用することができます。４つのPIM起動キー、上下キーはPDAと同様に機能します。HOMEボタンによりホーム画面に移動、MENUボタンによりメニューを表示、CMDボタンにより、コマンドバーを表示できます。三点メニューからソフトリセット、画面のモノクロ、グレイスケール、カラー表示切替、動作速度の変更、ソフトウェア、データのインストール、バックアップなどが可能です。
index.htmlを保存することで、インターネット接続がない環境でも利用可能です。その場合、ネットワーク経由での初期アプリインストールができないため、別途入手/ダウンロード（ <https://tatsushi.com/parmos/apps.zip> から入手可能です ）したものをインストールしてください。

### 初期アプリのダウンロード

起動時に、初期アプリ（Address2 / Date2 / Memo2 / ToDo2、Amida de Go、
J-DOC Reader、Snakey）をダウンロードしてインストールするか選べます。
これらはリポジトリには含まれておらず、初回起動時にネットワーク経由で取得します。あとから⋯メニューの「初期アプリの再インストール」でも入れられます。

### 注意！！

### 公開ページ以外で利用する場合、ネットワーク経由での初期アプリのインストールは機能しない場合があります。その場合、<https://tatsushi.com/parmos/apps.zip> をダウンロードし、必要なソフトウェアを自身でインストールしてください。

### 同梱アプリ

- Launcher
- Prefs（設定）
- DA Launcher
- acWord Count

### 自分のアプリを入れる

.prc / .pdbファイルは、⋯メニューからインストールできます。

## できること・できないこと

できること:

- Palm OS 3.5向けアプリ（.prc）の実行
- DAの実行
- 基本PIM
- Hackも機能する場合があります。

できないこと:

- IrDA、Bluetoothなどのハードウェア機能
- Graffiti / Graffiti 2の手書き認識
- 共有ライブラリ（SysLibLoad / SysLibFindはライブラリなしとして応答します）
- HotSync

## データの保存とバックアップ

インストールしたアプリとデータはブラウザのストレージに保存されます。ページを再読み込みしても残ります。単一タブでの使用を前提としているため、複数のタブで同時に利用した場合の動作は不明です。５つまでのバックアップをブラウザのストレージ内に取ることが可能です。

Safari等一部のブラウザではアプリやデータが7日ほどで消える場合があります。ホーム画面に追加することでこの制限を回避できる場合があります。

また、ファイルによるExport/Import機能もあります。

## ライセンス

- Parm OS本体: MIT License（[LICENSE](LICENSE)）
- 作者の自作アプリ（J-DOC Reader、Snakey、DA Launcher、acWord Count）:
  パブリックドメイン
- PIMアプリ（Address2 / Date2 / Memo2 / ToDo2）にはSDKサンプル由来の著作権が適用されます（[NOTICE](NOTICE)参照）
- フォント（美咲フォント、東雲フォント等）は各配布条件に従います
- Palm OSのROMは含みません。テストに利用した3rd Partyアプリは含みません。 （テストに使ったアプリは [TEST-APPS.md](TEST-APPS.md) に一覧表示されています。）
- Palm、Palm OSは各権利者の商標です。本プロジェクトは権利者と提携・承認関係にありません

詳しくは [NOTICE](NOTICE) を参照してください。

## 開発者向けドキュメント

互換性の考え方、ビルド方法、テストについては[DEVELOPERS.md](DEVELOPERS.md) を参照してください。

## 著者

 YAMADA Tatsushi （Hacker Dude-san） <https://tatsushi.com>

---

# Parm OS (English)

Parm OS is a Palm OS 3.5-compatible environment that runs in your browser. No Palm OS ROM is required. It aims to provide functionality equivalent to Palm OS 3.5 running on a Palm IIIc.

## Try it now

Public page: <https://tatsushi.com/parmos/>

## Features

- Reproduces a Palm IIIc-class environment (160×160 color, Palm OS 3.5) at the software level
- No Palm OS ROM is required, so you can start using it right away.
- Runs as a single HTML file, so it also works when saved on a PC, smartphone, or other device.
- Internationalization support: currently English, Japanese, German, Italian, French, and Spanish
- Aims for API-level compatibility, though compatibility is still a work in progress.

## How to use

Just go to <https://tatsushi.com/parmos/> and you can start using it right away. The four PIM launch keys and the up/down keys work just like on a PDA. The HOME button takes you to the home screen, the MENU button shows the menu, and the CMD button shows the command bar. From the three-dot menu you can do a soft reset, switch the display between monochrome, grayscale, and color, change the running speed, install software and data, make backups, and more.
By saving index.html, you can also use Parm OS without an internet connection. In that case, the initial apps cannot be installed over the network, so please install ones obtained/downloaded separately (available from <https://tatsushi.com/parmos/apps.zip>).

### Downloading the initial apps

At startup, you can choose whether to download and install the initial apps (Address2 / Date2 / Memo2 / ToDo2, Amida de Go, J-DOC Reader, and Snakey). These apps are not included in the repository; on first launch they are fetched over the network. You can also install them later via "Reinstall initial apps" in the ⋯ menu.

### Caution!!

### When using Parm OS anywhere other than the public page, installing the initial apps over the network may not work. In that case, download <https://tatsushi.com/parmos/apps.zip> and install the software you need yourself.

### Bundled apps

- Launcher
- Prefs (settings)
- DA Launcher
- acWord Count

### Installing your own apps

You can install .prc / .pdb files from the ⋯ menu.

## What it can and cannot do

What it can do:

- Run apps for Palm OS 3.5 (.prc)
- Run DAs (Desk Accessories)
- Basic PIM
- Hacks may also work in some cases.

What it cannot do:

- Hardware features such as IrDA and Bluetooth
- Graffiti / Graffiti 2 handwriting recognition
- Shared libraries (SysLibLoad / SysLibFind respond as if no library is present)
- HotSync

## Data storage and backup

Installed apps and data are stored in your browser's storage and remain after reloading the page. Parm OS assumes use in a single tab, so behavior when used in multiple tabs at the same time is unknown. You can keep up to five backups in the browser's storage.

In some browsers, such as Safari, apps and data may be deleted after about seven days. Adding Parm OS to your home screen can help you avoid this limitation.

File-based Export/Import is also available.

## License

- Parm OS itself: MIT License ([LICENSE](LICENSE))
- The author's own apps (J-DOC Reader, Snakey, DA Launcher, acWord Count): public domain
- The PIM apps (Address2 / Date2 / Memo2 / ToDo2) are subject to copyrights derived from the SDK samples (see [NOTICE](NOTICE))
- Fonts (Misaki Font, Shinonome Font, etc.) are subject to their respective distribution terms
- No Palm OS ROM is included. Third-party apps used for testing are not included. (The apps used for testing are listed in [TEST-APPS.md](TEST-APPS.md).)
- Palm and Palm OS are trademarks of their respective owners. This project is not affiliated with or endorsed by those owners.

See [NOTICE](NOTICE) for details.

## Developer documentation

For the approach to compatibility, how to build, and testing, see [DEVELOPERS.md](DEVELOPERS.md).

## Author

YAMADA Tatsushi (Hacker Dude-san) <https://tatsushi.com>