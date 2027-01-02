# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-26 · 在验证商业机会之前先不接入付费API；当务之急是把工具区做完善（7名用户因工具问题未能完成任务而流失） — owner's words: "咱之前聊过很多次了，在验证商业机会之前，先不接入付费API。你现在当务之急是把工具区做完善，我看了下线上用户数据，7个用户都是因为工具有问题导致没能完成任务才离开的" — why: 站长 2026-12-26 明确调转优先级：工具可用性优先于商业化接线 (from dijiang:turn_aa14d134c2494e6a890f)
- 2026-12-22 · 长期规则：商业机会验证成功之前，站点不接入、不调用任何付费 API（含付费生成通道与收款开闸）；验证达标后先摆数据、由站长拍板再评估接入 — owner's words: "之前讨论过，在验证完商业机会之前，不要调用付费api。如果商业机会验证成功，再调用付费api" — why: 站长再次重申的节奏：先用免费档跑流量验证商业价值，达标后再评估接付费 API (from dijiang:turn_be4d45e1d7f94e6aa170)
- 2026-12-21 · 商业节奏：前期不接任何付费生成 API（Replicate 不绑、云端档不上），先跑免费档验证商业价值，达标后再评估是否接付费 API；站点保持云端「即将开放」标法 — owner's words: "之前已经说过了，前期先不接付费api，待验证商业价值后再评估是否接付费api" — why: 站长重申商业化节奏，避免任何一侧提前把云端付费生成或收款对访客放开 (from dijiang:turn_000583f95a324435a054)
- 2026-12-20 · Clothes Swap 转化漏斗规则（站长拍板）：免费=水印+非高清，付费=高清+无水印；首次下载即强制登录；真实性底线与成本护栏（免费层零成本、日上限、去重、失败不扣费）不动。 — owner's words: "改成第一次生成免费，但第一次下载就要强制登录（不再是第二次起）；免费和付费的感知差异改为：免费版带水印+非高清，付费版高清+无水印+优先队列。成本护栏和真实性底线仍守住。" — why: 站长两轮明确拍板的漏斗方向，后续方案与实施都以此为准。 (from dijiang:turn_4f1e2553c4fc44fc880b)
- 2026-12-20 · 工具区重做：必须先出方案获站长点头；确认前不改代码、不恢复自动上线、不动任何线上文件 — owner's words: "我点头确认后再改代码；确认之前不要恢复自动工作、不要动任何线上文件。" — why: 站长三轮重申的最高优先级规则 (from dijiang:turn_724ae83754674b40991f)

## Never do
_(none yet)_

## Product decisions
- 2026-12-30 · The paid cloud swap lane's provider is Replicate per the backend contract: backend/replicate.mjs calls api.replicate.com/v1/models/{model}/predictions (REPLICATE_IMAGE_MODEL, default cuuupid/idm-vton); /api/swap/cloud an — why: check_backend failed "backend/openai.mjs reaches api.openai.com, a service the approved plan did not choose"; the contract names api.replicate.com; owner O2 keeps paid APIs off until the business case is validated, so the 503 not-connected state is the intende (from run_21b6a897-63f)
- 2026-12-21 · Clothes Swap Google sign-in uses the site's own GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET directly on both Workers (no Shipsite broker); /api/auth/google/start redirects to accounts.google.com with its own /api/auth/google/c — why: Owner added its own client in Studio (2026-12-21); live code already preferred it over the broker, secrets piped to prod and preview Workers, sign_in_ready:true verified live, broker secrets never existed on either Worker. (from run_1e068998-b88)
- 2026-12-20 · Waffo store STO_4guBuG5yqQUKdqZUBEHF0t (test+live shared, ZCode-built) already matches the pricing canon: pack $2.99 one-time, Pro $5/mo, Pro-annual $50/yr, Free not a product — no product created, edited or deleted. The — why: orq_rsetfnv1w8 inventory audit 2026-12-20: inventory showed the 3 canon products, nothing extra, nothing missing; baseline per the owner's own instruction is backend/pricing.mjs. store.prodEnabled=false — production selling waits on Waffo KYB. (from run_1155cb54-e49)
- 2026-12-18 · When paid features launch on Clothes Swap, turn the swap-processing wait into a paid upsell (pay to speed up processing / priority queue) to raise conversion. — why: Owner request 2026-12-18: record for later, do not build now. Pair with the new progress feedback during the wait. (from dijiang:turn_95923fa1e93e4285b695)
- 2026-12-16 · 站长域名 swaptryon.com（Spaceship 注册）：Cloudflare zone 已建（pending），NS=dakota.ns.cloudflare.com / maria.ns.cloudflare.com，已设 SSL Full(strict)+TLS1.2+Always HTTPS；站长在注册商改 NS 激活后，下次生产部署自动绑 apex/www 并设 NEXT_PUBLIC_SITE_URL=https:/ — why: orq_r58qp8x14d：站长问非 Cloudflare 购买的域名名称服务器怎么配；zone 激活前不设站点 URL、不手动绑 apex/www（平台域名规则）。 (from run_8cbdd9db-e9b)

## Open issues
- 2027-01-01 · 外链 Bot 在线且例程正常（competitor_pull / backlink_publish 均在跑），但免费目录实际投放率低：近期批次 12 连跳（no_dynamic_receipt / submit_unavailable / already_reported 等），历史实测 placedPerDay≈3.7，日目标 10 常难达成；stock.ready 仍有 52 个可用目标，非库存耗尽。catchup 路由仅限 Bot — why: 后续再报「外链停了」时先对照此结论：Bot 正常运行只是成功率低，不是断线或库存枯竭，勿重复排查或上报平台问题。 (from dijiang:turn_f0eb8d351ad44799b970)
- 2026-12-27 · QA keeps finding: commerce:named-plan-cta:checkout:/pricing/ — a checkout link has a missing, unapproved or conflicting plan. Match the control, tier and billing period to the approved contract. Do not default to another — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_d84e888c-a7c-infra-qa)
- 2026-12-27 · QA keeps finding: site-outcome:checkout-manage-missing: the site sells a subscription and its pricing page offers no way to manage or cancel it, on the page or in its menus (a control marked data-shipsite-billing-portal  — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_d84e888c-a7c-infra-qa)
- 2026-12-27 · 本周期站长 Cloudflare 浏览器不可用（cloud_browser_held），设计阶段 render_draft 无法出首屏图；已用 self_check_draft 静态检查顶上，首屏 HTML 草稿已存于设计文档流。 — why: 两次调用均报 owner_browser_unavailable，属环境限制而非设计缺陷；后续 build/QA 轮次若浏览器恢复应先实测首屏桌面+手机渲染。 (from run_21637268-c45-design)
- 2026-12-22 · Clothes Swap 设计契约已全部通过（check_design 14 项 checks_left:0），首屏 HTML 草稿已存档但未绘制：render_draft 因 owner_browser_unavailable:cloud_browser_held 三轮失败 — why: 站长本月关闭了 Cloudflare 浏览器成本；浏览器恢复后下一轮一次 render_draft({"edits":"","pages":"/","states":"idle,ready,working,result"}) 即可绘制，无需重写草稿 (from run_82e60c90-415-design)
- 2026-12-16 · Clothes Swap design stage render still owed: owner_browser_unavailable (cloud browser held) blocked render_draft again on 2026-12-16 in run design t2; home first-screen HTML stays archived source-clean via self_check_dra — why: Two design runs in a row could not render; the first screen has never been visually verified. (from run_dc418cc2-fec-design)
- 2026-12-14 · Clothes Swap 设计阶段 render_draft 无法出图：owner_browser_unavailable（站长云浏览器额度用尽），首屏完整 HTML 已随 check_design 存档交付，待浏览器恢复后由构建/QA 出图核对首屏（工具一屏主路、软尺接缝、未就绪主按钮「Add your photo to start」）。 — why: run 设计回合 render_draft 两次被 owner_browser_unavailable 拒绝；首屏从未被渲染验证过，构建阶段出图时应对照存档草稿核对。 (from run_9a32c12c-8e4-design)

## Lessons
- 2026-12-13 · finish 会拒绝仅因 todo 未清空的收尾；设计回合结束时把 todo 全部标 done/deferred 再调 finish，并先调 self_review（这次还要求了 remember）。 — why: 上一回合工作全部完成，仅因 6 条 todo 处于 open 状态被 finish 拒绝一次。 (from run_b927773b-860-design)
