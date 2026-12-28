# hooks の動作確認の記録

Windows の Claude Code 2.1.358（Sonnet 5.6）で、架空の repo を使って確かめた結果です。

## 起動

- `--settings` で渡した hooks は、利用者とプラグインの hooks と一緒に動く。
- 初めて開くフォルダでは、信頼するかを尋ねる画面が先に出る。この画面が出ている間、hook は動かない。
- `--resume` では `session_id` が変わらず、`SessionStart` の `source` は `resume` になる。
- `/clear` では `SessionEnd`（`reason: "clear"`）のあとに `SessionStart`（`source: "clear"`）が届き、`session_id` が変わる。
- 存在しない ID を `--resume` に渡すと、すぐに終了する。
- `/clear` のあとに指示を出さないまま終了し、同じ ID を `--session-id` に渡すと、すぐに終了する。そのため、会話がないセッションは毎回新しい ID で起動する。
- `UserPromptSubmit` の `additionalContext` で概要の登録を頼むと、`cctl overview` が実行された。`permissions.allow` に `Bash(cctl overview:*)` があれば確認は出ない。

## 質問（`PreToolUse`、`tool_name: "AskUserQuestion"`）

- `permissionDecision: "allow"` と `updatedInput.answers` で答えられる。複数選択は文字列の配列、自由記述は任意の文字列で渡せる。
- hook が待っている間、質問の画面は端末に出ない。何も出力せずに終わると、普段の画面が出る。このとき `PermissionRequest`（`tool_name: "AskUserQuestion"`）も届く。
- 待っている間に Esc を押すと `Interrupt` が届き、hook は途中で終わる。

## 許可（`PermissionRequest`）

- hook が待っている間も、許可の画面が端末に出る。どちらからでも答えられる。
- 端末で許可すると `PostToolUse` が届くが、待っている hook は終わらない。`tool_name` と `tool_input` が同じ `PostToolUse` が届いたら、アプリが判断項目を消す必要がある。
- 許可したツールが失敗すると、`PostToolUse` の代わりに `PostToolUseFailure` が届く。
- 端末で「No」に指示を添えて断ると、断ったことを知らせる通知は届かず、Claude はそのまま次の作業に進む。画面で回答を待っている許可の項目は、このとき番の終わりまで残る。計画と、端末に任せた項目は、同じ agent の次のツールの通知で消す。
- 計画の承認は `tool_name: "ExitPlanMode"` で届き、`tool_input.plan` に計画の全文が入る。

## タスク一覧

- Opus 4.7、Sonnet 4.6、Haiku 4.5 より新しいモデルでは、タスク一覧のツールが初めは使えない。環境変数 `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` を渡すと使える（[公式の説明](https://code.claude.com/docs/en/tools-reference.md)）。
- 作成: `PostToolUse`、`TaskCreate`、`tool_response: {"task": {"id": "1", "subject": "下調べ"}}`
- 更新: `PostToolUse`、`TaskUpdate`、`tool_input: {"taskId": "1", "status": "completed"}`。削除は `status: "deleted"`。

## 番の終わり

- `Stop`: `{"stop_hook_active": false, "last_assistant_message": "…", "background_tasks": [], "session_crons": []}`
- バックグラウンドのサブエージェントが動いていると、`background_tasks` に `{"type": "subagent", "status": "running"}` が入る。終わると `UserPromptSubmit` から次の番が始まる。
- `Interrupt`: `{"source": "user", "reason": "stop", "via": "terminal"}`
- `agent_id` が付いた `SubagentStop` は、サブエージェントを使っていないときにも届く。

`StopFailure` は再現していない。公式ドキュメントの記載に従って扱う。

## 通しの確認

アプリから実際の claude を動かし、次のことを確かめた。

- 最初の指示で概要が登録される。目的を渡したセッションでは登録を頼まない。
- 質問が前提、判断、推奨の理由に分かれて届き、画面からの回答で作業が進む。
- 許可すると実行され、許可しないと実行されない。
- 分割の指示で `cctl add` が実行され、2件と3件のどちらでもすべて追加された。最初の指示に worktree の作成を含めると、それぞれ別の worktree で作業した。
- 作業を残して終えると残りが登録されて「途中で停止」になり、残りがなくなると「完了」になる。
- `/clear` で概要が空になる。
- アプリを再起動しても、会話の続きから再開できる。

## ほかのセッションからのメッセージ

Claude Code 2.1.358（Haiku 5.5）で、待機中の2つのセッションに別のセッションから `SendMessage` を送った。

- 設定なしのセッションは、届いたメッセージで番を始め、返答した。
- `--settings` で `crossSessionInbound: "refuse"` を渡したセッションは、何もしなかった。送った側の表示はどちらも成功になる。

## トークン消費

`node scripts/measure-tokens.ts` で、関数とテストを1つずつ書いて実行する小さな作業を、アプリの引数を付けた場合と付けない場合に3回ずつ実行した（Sonnet 5.6、中央値）。

| | 合計のトークン | 費用の目安 |
|---|---|---|
| 通常 | 158,421 | 0.130ドル |
| アプリ | 159,669（+0.8%） | 0.129ドル（−0.4%） |

- アプリの3回のうち1回は、やり取りが1回増えて合計が約25%多かった。費用はほぼ同じだった。
- この計測は `claude -p` で行ったため、質問に前提と推奨の理由を書く分は含まれない。
- タスク一覧のツールを常に使えるようにした最初の案では、合計が62.0%、費用が21.3%増えたため、採用しなかった。
