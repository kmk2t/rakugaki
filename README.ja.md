<h1 align="center">rakugaki</h1>

<p align="center">
  <b>コーディングエージェントが、あなたにラフ絵を頼めるようにする道具です。</b><br>
  言葉で説明するより、描いたほうが早いことがあります。rakugaki は PC やスマホのブラウザに小さな描画ページを開き、<br>
  描いた絵を PNG（頼まれれば SVG も）でエージェントに渡します。
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-brightgreen" alt="Node.js 22 以上">
</p>

<p align="center"><a href="README.md">English</a></p>

<p align="center">
  <img src="media/demo.gif" width="900" alt="エージェントがコマンドを実行し、ユーザーがブラウザでダッシュボードのラフを描いて Done を押すと、コマンドが PNG の場所を出す">
</p>

rakugaki は、スキルを 1 つ持つ Claude Code のプラグインです。配置・形・図が言葉で伝えにくいとき、Claude があなたに描いてもらうよう頼みます。絵は手元から出ません。ページは自分の PC から配られ、どこにもアップロードされず、テレメトリもありません。

## 入れ方

Claude Code で marketplace を足し、プラグインを入れます。ビルドは要りません（Node.js 22 以上が要ります）。

```text
/plugin marketplace add kmk2t/rakugaki
/plugin install rakugaki@rakugaki
```

ユーザー設定（`~/.claude/settings.json`）に次を書いても入ります。次のセッションが取得して入れます。

<!-- generated:settings -->

```json
{
  "extraKnownMarketplaces": {
    "rakugaki": {
      "source": { "source": "github", "repo": "kmk2t/rakugaki" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { "rakugaki@rakugaki": true }
}
```

<!-- /generated:settings -->

Claude が毎回たずねずにコマンドを動かせるようにするには、同じファイルの `permissions.allow` に `"Bash(rakugaki:*)"` も足します。更新のしくみは、説明書の[入れ方](docs/rakugaki.ja.md#入れ方)にあります。

### Claude Code を使わないとき

コマンドは npm のパッケージ [`rakugaki`](https://www.npmjs.com/package/rakugaki) としても入れられます。自分の端末から打つときや、ほかのエージェントから使うとき（[ほかのエージェントから使う](#ほかのエージェントから使う)）に使います。

```sh
npm install -g rakugaki
rakugaki --open --title "ダッシュボードのレイアウトを描いてください"
```

入れずに 1 回だけ動かすなら `npx rakugaki --open --title "ダッシュボードのレイアウトを描いてください"` です。

## 頼み方

言うだけです。

- 「ダッシュボードの配置を描かせて」
- 「ロゴの形を描くね」
- 「この 3 つのサービスのつながりを描かせて」

配置や構図について文章で質問しそうなときに、描いたほうが早ければ、Claude のほうから描くよう頼むこともあります。

## 何が起きるか

1. **Claude が URL を渡します。** `rakugaki --title "ダッシュボードの配置を描いてください"` を実行して手元で小さなページを立ち上げ、返事に URL を書きます。`--title` の文は描画ページの上に出る 1 行です。チャットが見えないスマホでも、何を描くかが分かります。ファイル名にもなります。
2. **PC かスマホで描きます。** この PC のブラウザで開いてマウスで描くか、スマホ（同じ Wi-Fi）で開いて指で描きます。ペン、直線、四角、2 種類の消しゴム、移動と編集、色と太さ、取り消しとやり直しが使えます。
3. **Done を押すと、Claude が絵を読みます。** コマンドは PNG を保存して終了し、Claude が何が描いてあると受け取ったかを伝え、合っているかをたずねます。**Cancel** なら絵なしで終わります。

<p align="center">
  <img src="media/phone.png" width="900" alt="PC の描画ページに、スマホで開く URL が出ている。横向きに持ったスマホで同じページを開き、指で絵を描いている">
</p>

返ってくるのは、Claude が作業しているフォルダの PNG で、名前は日時と title から作ります（`20261206-022530-ダッシュボードの配置を描いてください.png`。同じ名前のファイルは上書きしません）。Claude が正確な位置や大きさを知りたいときは、1 本の線が 1 つの `<path>` の [SVG](media/example.svg) も書きます。コマンドは次のように出します。

```text
png=/path/to/project/20261206-022530-ダッシュボードの配置を描いてください.png
strokes=12
```

git の repo の中では、追跡していないファイルとして出ます。`.gitignore` に `/[0-9]*-*.png` と `/[0-9]*-*.svg` を足してください（[安全面](docs/rakugaki.ja.md#安全面)）。

<p align="center">
  <img src="media/example.png" width="520" alt="rakugaki で描いたダッシュボードのラフ。サイドバー、3 枚のカード、グラフ、3 枚目のカードを囲む赤い丸">
</p>

ページは開いている間、URL を知っている人ならローカルネットワークから開けます。共有 Wi-Fi・公共 Wi-Fi では使わないでください（[安全面](docs/rakugaki.ja.md#安全面)）。スマホで開けないときは[困ったとき](docs/rakugaki.ja.md#困ったとき)を見てください。

## スクショに書き込む

Claude が作った画面への意見を伝えたいとき、または画面を指して「スクショに書き込ませて」と言うと、Claude はスクショをペンの下に出して、この PC のブラウザで開きます。直してほしいところを丸で囲んだり書き込んだりして **Done** を押すと、Claude は読み取った内容を 1 つの書き込みにつき 1 行で伝え、合っているかを確かめてから直します。

```sh
rakugaki --open --background shot.png --format both --title "直してほしいところに書き込んでください"
```

スクショも、**Done** を押すまではページと同じくローカルネットワークに出ます。受け付ける大きさは[スクショに書き込む](docs/rakugaki.ja.md#スクショに書き込む)にあります。

## 叩きから始める

「ログイン画面の叩きを置いて」と頼むと、Claude が箱や線を自分で並べて、URL を渡します。開いたら、直してほしいことをチャットで伝えます（「このボタンを右に」。「この」と言うときはページで図形を選んでおきます）。Claude は開いているページの絵をその場で直し、絵を見て、何を直したかを伝えます。自分で動かしたり描き足したりもでき、よければ **Done** を押します。**Done**・**Cancel** を押せるのはあなただけです。

```sh
rakugaki --draft draft.json --timeout 1800 --title "ログイン画面の叩き"
```

叩きは画像ではなく、動かせる図形です。Claude はこの PC のコマンド `rakugaki call` で直すので、スマホで開いていても効きます。仕組みは[叩きから始める](docs/rakugaki.ja.md#叩きから始める)にあります。

## ほかのエージェントから使う

`rakugaki` はふつうのコマンドなので、シェルのコマンドを実行できて、画像ファイルを見られるエージェントなら使えます（[Claude Code を使わないとき](#claude-code-を使わないとき)のとおり `npm install -g rakugaki` で入れます）。コマンドは **Done** を押すまで待つので、エージェントにはバックグラウンドで（または長いタイムアウトで）動かし、あとで `png=` のファイルを読ませます。`AGENTS.md` など、エージェントへの指示を書く場所に次のように書いておけば足ります。

```md
## ラフ絵

配置・形・流れが言葉で伝えにくいときは、私に描かせてください。
`rakugaki --open --title "<描いてほしいもの>"` をバックグラウンドで実行します。
描画ページが開き、私が Done を押すまで待ちます（最長 10 分）。
終わったら、出力の `png=` に続くパスの画像を見てください。
終了コード 3 は私がやめたとき、124 は時間切れです。
```

## オプション

ふだんは Claude が選びます。自分で、またはほかのエージェントから `rakugaki` を動かすときのための一覧です。ファイルは今いるフォルダに `<yyyyMMdd-HHmmss>-<title>.png` の名前で書きます（[ファイル名](docs/rakugaki.ja.md#リファレンス)）。

<!-- generated:options -->

| オプション                      | 意味                                                                                                                                                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--title <text>`                | 描画ページの上に出す 1 行（描いてほしいものなど。200 文字まで）。ファイル名にもなる: `--title login` は `<yyyyMMdd-HHmmss>-login.png` を書く（渡さないと `…-drawing.png`）。                                                                                                         |
| `--background <file>`           | 描く下地にする PNG か JPEG（スクショなど）。絵は画像の大きさになり、`png=` は画像に書き込みを重ねたもの。`--size` とは使えない（終了コード 2）。                                                                                                                                     |
| `--draft <file>`                | 絵の始めに置く図形の JSON ファイル（`rakugaki call` の `path2draw_edit_shapes` の入力と同じ形。5 MB まで）。描く人が動かしたり直したりでき、**取り消し**では消えない。                                                                                                               |
| `--size <WxH>`                  | 絵の大きさを固定する。`1280x960` のように指定し、各辺 100〜4000。指定しないと紙は 1280x960 で始まり、描く人が画面で変えられる。線と消しゴムはこの大きさに合わせて拡大縮小される（上限は基準の紙の大きさ）。1280x960（縦長なら 960x1280）より大きいと、縮めずに縦横にスクロールする。 |
| `--format <f>`                  | `png`（既定）、`svg`、`both`: 書くファイル。標準出力には、書いたファイルが並ぶ。                                                                                                                                                                                                     |
| `-o <folder>`, `--out <folder>` | ファイルを書き出すフォルダ（既定: コマンドを実行したフォルダ）。無ければ作る。ファイル名は `--title` から作り、同じ名前のファイルは上書きしない（`-2`、`-3`… を付ける）。                                                                                                            |
| `--open`                        | この PC の既定のブラウザでページを開く。                                                                                                                                                                                                                                             |
| `--port <n>`                    | 待ち受けるポート（既定: 空いているポート）。                                                                                                                                                                                                                                         |
| `--timeout <sec>`               | 絵を待つ時間（既定 600、最大 86400）。時間切れは終了コード 124。                                                                                                                                                                                                                     |
| `-h`, `--help`                  | ヘルプを出す。                                                                                                                                                                                                                                                                       |

<!-- /generated:options -->

## もっと知る

- [説明書](docs/rakugaki.ja.md): オプション・出力・終了コード・[安全面](docs/rakugaki.ja.md#安全面)・[困ったとき](docs/rakugaki.ja.md#困ったとき)。
- [版ごとの変更](CHANGELOG.md)、[作りと確かめ方](CONTRIBUTING.md)、[セキュリティの問題の報告](SECURITY.md)（どれも英語）。

## ライセンス

[MIT](LICENSE)。名前の rakugaki は、日本語の「落書き」です。描画ページには [path2draw](https://github.com/kmk2t/path2draw)（MIT）が入っています。そのライセンスは、パッケージの `dist/THIRD-PARTY-LICENSES` に入っています。
