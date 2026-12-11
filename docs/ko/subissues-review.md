# #4 하위 이슈 검토 메모

작성일: 2026-12-11 · 대상: rulesync 43.11.0, Kitroom `claude/kitroom-4-subissues` 브랜치

#4의 하위 이슈 중 이번에 구현하지 않은 것들의 검토 결과와, 진행하려면 필요한 것을 적어 둔다.
구현한 것: #30 표준 따르기, #31 표준과 다른 점, #28 표준을 git에서 받아 오기, #32 표준에 제안하기, #46 사용량, #49 Codex 명령 규칙, #50 Codex hooks.

## #29 git으로 내 기기 간 설정 동기화 — 지금 기능으로 가능, 자동 push는 보류

지금 있는 기능만으로 할 수 있다 (사용법의 "Sync between your own computers").

1. 노트북: `묶음 내보내기…`로 묶음 파일을 만들어 개인 저장소에 커밋·push (사용자가 직접)
2. 데스크톱: `표준…` → `git에서…`로 그 저장소를 표준으로 따르기, 이후 `새 버전 확인`

표준 규칙이 그대로 동기화 규칙이 된다: 데스크톱에서 그대로 둔 항목은 새 버전을 따르고, 데스크톱에서 고친 항목은 남으며 "표준과 다른 점"에 보인다. 비밀값은 묶음에서 `${VAR}`로 바뀌므로 저장소로 나가지 않고, 데스크톱에서 넣은 값은 새 버전에서도 유지된다.

만들지 않은 것: Kitroom이 직접 커밋·push 하는 버튼. 사용자 저장소(원격)에 쓰는 일이라 다음을 먼저 정해야 한다.
- push 전에 묶음 diff를 보여 줄지, 커밋 메시지·브랜치를 누가 정할지
- 두 기기에서 같은 항목을 고쳤을 때(양쪽 다 변경) 어느 쪽을 남길지. 지금 표준 규칙은 "받는 쪽 우선"
- 비밀값 검사(`findTokens`)는 내보내기에 이미 있다. push도 같은 검사를 거쳐야 한다

## #49 Codex 권한 — 구현함 (명령 규칙만, 별도 파일)

rulesync 43.11.0의 Codex 권한 출력(`generate --targets codexcli --features permissions`)은 쓰지 않는다. 임시 폴더에서 돌려 본 결과:

- `.codex/config.toml`의 `default_permissions`를 사용자 값에서 `"rulesync"`로 바꾸고, 규칙에 없던 `approval_policy = "on-request"`·`approvals_reviewer = "auto_review"`를 넣고, 요청하지 않은 `".git/**" = "write"` 등이 든 `[permissions.rulesync]` 프로필을 만든다
- `npm test`(정확히 그 명령)가 접두사 규칙이 되어 `npm test --anything`까지 허용된다

구현(`write/codex-rules.ts`): Codex 공식 문서(규칙, 2026-12)의 `prefix_rule` 형식으로 Kitroom 전용 파일 하나만 쓴다.
- 위치: `~/.codex/rules/kitroom.rules`, 프로젝트 `.codex/rules/kitroom.rules`(Codex는 신뢰한 프로젝트에서만 읽음). Codex가 "항상 허용"을 저장하는 `default.rules`와 `config.toml`의 샌드박스·승인 설정은 건드리지 않는다
- 원본 `source/codex-rules.json` (`pattern`·`decision`·`justification`). 목록을 비우면 Kitroom이 쓴 그대로일 때만 파일 삭제, 관리 중단 때는 남김
- `Claude Code 권한에서 추가`: `Bash(cmd:*)`·`Bash(cmd *)`만 바꾼다(allow → allow, ask → prompt, deny → forbidden). 명령 전체(`Bash(npm test)`)·와일드카드가 든 규칙은 넓어지므로 넣지 않고 알린다
- 미리보기 경고 `codex-allow-rules`: 새 허용 규칙(샌드박스 밖에서 묻지 않고 실행)

아직 확인하지 않은 것: 실제 Codex로 읽어 보지 않았다(공식 문서의 형식과 `codex execpolicy check`로 확인 가능). Codex는 규칙 기능을 실험 기능으로 표시한다.

## #50 Codex hooks — 구현함 (`hooks.json`, rulesync 없이)

Codex 공식 문서(hooks, 2026-12): `~/.codex/hooks.json`·프로젝트 `.codex/hooks.json`, Claude Code와 같은 모양(이벤트 → matcher 묶음 → `{type: "command", command, timeout}`), 셸 도구 이름도 `Bash`. 기본으로 켜져 있고, 새로 생기거나 바뀐 hook은 `/hooks`에서 신뢰하기 전까지 건너뛴다. hook은 세션 폴더에서 실행되고 `CLAUDE_PROJECT_DIR`는 없다.

구현(`write/codex-hooks.ts`): Claude Code hooks처럼 rulesync 없이 쓴 그대로 저장·적용한다.
- 원본 `source/codex-hooks.json`(0600). 시작할 때 지금 `hooks.json`의 `hooks`를 가져오므로 사용자 hook이 지워지지 않는다. 파일의 다른 키(`description`)는 유지
- 편집 화면은 Claude hooks와 같은 것(command의 matcher·명령·timeout). `mcp_tool` 등 다른 종류와 `statusMessage`·`commandWindows` 같은 필드는 보존
- `Claude Code hooks에서 추가`: Codex에도 있는 이벤트의 command hook만 가져온다(저장 전까지 반영 안 됨). `$CLAUDE_PROJECT_DIR`를 쓰는 명령은 알린다
- 미리보기 경고 `codex-hook-commands`, Kitroom 밖에서 바뀌면 "이 내용 유지"로 다시 가져오기
- `config.toml`의 `[hooks]` 표는 읽지도 쓰지도 않는다

아직 확인하지 않은 것: 실제 Codex로 읽어 보지 않았다. 신뢰 정보를 Codex가 어디에 저장하는지 문서에 없어, 그 저장이 `hooks.json`을 바꾸면 "Kitroom 밖에서 바뀐 파일"로 보일 수 있다.

## #32 새 MCP·스킬 도입 승인 흐름 — 구현함 (`표준에 제안하기`)

자체 서버 없이 git 저장소의 PR 리뷰를 승인 단계로 쓴다.

- 팀 표준 묶음을 저장소에 두고 PR로만 바꾼다(저장소의 브랜치 보호·리뷰어 규칙). 팀원은 `git에서…`로 따르고 `새 버전 확인`으로 받는다(#28)
- 팀원이 혼자 더한 MCP·스킬은 "표준과 다른 점"의 "나에게만 있는 항목"에 보인다(#31). 이것을 표준에 넣으려면 그 항목만 `묶음 내보내기…`로 묶어 PR에 올린다
- 구현: `표준…` 창의 "표준에 제안하기"가 고른 항목을 넣은 새 표준 버전을 파일로 저장한다. 사용자가 그 파일로 PR을 연다
- 앱이 막지는 않는다(원칙: 강제하지 않음). 남은 후보: 표준에 없는 MCP를 적용할 때 미리보기 경고

## #46 스킬·MCP 사용량 보기 — 구현함 (`사용량…`, 아래 기준대로)

인증 파일은 대상이 아니다. 쓸 수 있는 원천은 각 CLI의 대화 기록뿐이다.

- Claude Code: `~/.claude/projects/<폴더>/*.jsonl`의 `tool_use` 항목. MCP는 도구 이름 `mcp__<서버>__<도구>`, 스킬은 `Skill` 도구 호출의 입력(스킬 이름)
- Codex: `~/.codex/sessions/**/rollout-*.jsonl`의 함수 호출 기록 (MCP 도구 이름 형식은 실제 설치로 확인 필요)

주의할 점:
- 이 파일들은 대화 내용 전체를 담는다. 인증 파일은 아니지만 민감하다 → 줄 단위로 읽으며 도구 이름만 세고, 내용은 메모리에 남기지도 저장하지도 않는다. 결과는 (이름, 횟수, 마지막 사용일)만
- 켜고 끄는 설정 대신 `세기` 버튼을 누를 때만 읽는다(기본 꺼짐과 같은 효과). 범위는 적용 대상(전역/이 프로젝트)을 따른다
- 기록 형식은 공식 문서에 없다 → `verified: false`, 형식이 바뀌면 조용히 0이 되지 않게 "읽지 못함" 표시
- 파일이 클 수 있다 → 도구 호출이 있을 만한 줄만 JSON으로 읽고, 최근 수정 파일부터 5000개까지. 증분 읽기(파일 크기·수정 시각 기억)는 하지 않았다(결과를 저장하지 않으므로)

## #47 같은 프롬프트를 여러 CLI에 동시 실행 — P1 이후 권장

실행 창이 이미 pty라 입력을 여러 창에 보내는 것 자체는 어렵지 않다. 앱이 AI를 부르지 않고 공식 CLI에 키 입력만 보내므로 원칙에도 맞다.
다만 CLI마다 권한 확인·대화형 질문이 달라 "동시에"가 곧 어긋나고, 비교 화면(결과 나란히 보기)까지 가면 범위가 커진다. CLAUDE.md의 "병렬 실행을 v0.1 핵심으로 키우지 않는다"에 따라 P1 이후로 둔다.

## #48 워크트리별 CLI 실행 — P1 이후 (원칙상)

CLAUDE.md "하지 않을 것: 병렬 실행·worktree 관리를 v0.1 핵심으로 키우는 것 (P1 이후)". 손대지 않았다.
