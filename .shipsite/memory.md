# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-18 · When paid features launch on Clothes Swap, turn the swap-processing wait into a paid upsell (pay to speed up processing / priority queue) to raise conversion. — why: Owner request 2026-12-18: record for later, do not build now. Pair with the new progress feedback during the wait. (from dijiang:turn_95923fa1e93e4285b695)
- 2026-12-16 · 站长域名 swaptryon.com（Spaceship 注册）：Cloudflare zone 已建（pending），NS=dakota.ns.cloudflare.com / maria.ns.cloudflare.com，已设 SSL Full(strict)+TLS1.2+Always HTTPS；站长在注册商改 NS 激活后，下次生产部署自动绑 apex/www 并设 NEXT_PUBLIC_SITE_URL=https:/ — why: orq_r58qp8x14d：站长问非 Cloudflare 购买的域名名称服务器怎么配；zone 激活前不设站点 URL、不手动绑 apex/www（平台域名规则）。 (from run_8cbdd9db-e9b)

## Open issues
- 2026-12-16 · Clothes Swap design stage render still owed: owner_browser_unavailable (cloud browser held) blocked render_draft again on 2026-12-16 in run design t2; home first-screen HTML stays archived source-clean via self_check_dra — why: Two design runs in a row could not render; the first screen has never been visually verified. (from run_dc418cc2-fec-design)
- 2026-12-14 · Clothes Swap 设计阶段 render_draft 无法出图：owner_browser_unavailable（站长云浏览器额度用尽），首屏完整 HTML 已随 check_design 存档交付，待浏览器恢复后由构建/QA 出图核对首屏（工具一屏主路、软尺接缝、未就绪主按钮「Add your photo to start」）。 — why: run 设计回合 render_draft 两次被 owner_browser_unavailable 拒绝；首屏从未被渲染验证过，构建阶段出图时应对照存档草稿核对。 (from run_9a32c12c-8e4-design)

## Lessons
- 2026-12-13 · finish 会拒绝仅因 todo 未清空的收尾；设计回合结束时把 todo 全部标 done/deferred 再调 finish，并先调 self_review（这次还要求了 remember）。 — why: 上一回合工作全部完成，仅因 6 条 todo 处于 open 状态被 finish 拒绝一次。 (from run_b927773b-860-design)
