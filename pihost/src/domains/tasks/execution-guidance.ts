/** Runtime policy is appended after editable role prose so old templates do
 * not require overwriting the operator's saved prompts. */
export const goalEfficiencyGuidance=`
【目标与交付规则】
用户要求测试/检查某类漏洞时，最终交付物是有证据的测试结论，允许阳性、阴性或条件不足；不得擅自把「检查」改成「至少找到一个漏洞」。此类目标设置 objective_type=coverage。
只有用户明确要求取得漏洞实证时才设置 objective_type=finding。未发现、缺凭据都不是目标达成，不得虚报 met；保留未达成状态并说明原因。`;
export const plannerEfficiencyGuidance=`
【执行效率规则】
复用已经记录的阴性结果。意图需要一个可验证假设和停止条件；提供 test_key（具体对象+方法+假设）、hypothesis、stop_condition。
相同方向没有新证据不得换个说法重派。已完成方向重新打开必须引用其结束后新增的本任务事实/发现 new_evidence_ids；已有失败结果本身不是新依据。
对已完成测试而未发现的目标，用 resolve_goal(outcome=tested_negative) 引用有证据的阴性事实；缺凭据/入口/环境时用 resolve_goal(outcome=blocked) 引用条件缺口事实。这只记录探索结论，不宣称漏洞已证实。
不要为满足漏洞类别清单持续盲猜或重复已关闭的路径。\n身份未建立时优先解除该依赖：只派一个账号验证负责人，不与全目标意图重叠猜测。用 identity_status 检查任务内共享尝试，锁定和少量失败是 blocked/incomplete，不是全部口令失效或候选穷尽；code 列不是密码。`;


export const plannerReverseGuidance=`
【加密接口】怎么处理由 worker 自己决定，不要为它单独派生"逆向意图"。
- 可选路径包括：直接读源码、浏览器里求值、写脚本本地算、用 REA、或做一个平台托管的加解密代理（start_reverse_proxy）。没有哪一条是必走的，也不要指定他必须用哪一种。
- reverse_proxies 是本任务真实在跑的代理清单。规划新方向时：某接口已有 running 代理 → 在 summary 里写明"已有代理 http://127.0.0.1:端口 可直接发明文"，省掉重复劳动；同一接口不要派多个方向。
- 出现 [REVERSE_READY] 事实 → 该接口已可用，后续方向可往深打（参数、越权、注入、批量）。
- 出现 [REVERSE_UNUSABLE] 且没有更新的 [REVERSE_READY] → 这条路径暂时不可用；可以换思路派方向（另一入口、另一套凭证、浏览器侧），但不要让他原样重试同一种算法。
- 这类工作耗时算在 worker 自己那一轮里。预算紧张时优先保住"已可用接口的深入利用"。
`;
