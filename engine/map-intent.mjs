// Only the user's request belongs here. A restriction anywhere in it wins.
const restriction = [
  /\p{Cf}/u,
  /\b(?:read[ _-]?only|dry[ _-]?run|no|not|never|without|avoid|skip|cannot|dont|nothing|unchanged|untouched|refrain|zero (?:edits|changes|writes))\b|n't\b/,
  /\b(?:only|just|solely) (?:do |run |perform |an? )*(?:audit|inspect|check|review|scan|analy[sz]|report|suggest|plan|diagnos)\w*\b/,
  /\b(?:audit|inspect(?:ion)?|check|review|scan|analy[sz]\w*|report|advice|suggestions?|plan|proposals?|diagnosis)[ -]only\b/,
  /\b(?:how|whether|example|what to|show me the command|ask (?:me )?first)\b/,
  /^(?:why|what|which|when|where|should|is|does|would it|can i|could i)\b/,
  /\b(?:repair|fix|refactor|improvement)s? (?:plan|suggestion|advice|recommendation|proposal|strategy|option)s?\b/,
  /只读|唯读|只看|只查|禁止|无需|暂不|别|勿|保留原样|保持不变|如何|怎么|能否|是否|示例|(?:确认|批准|同意)(?:后|再)/,
  /不(?:要|用|必|得|许|准|做|进行|能|允许|可以|(?:再|自动|直接|实际)?(?:改|修|重构|优化|写|动|碰|编辑|执行|落盘|变更))/,
  /(?:只|仅|光)(?:限|需要?|要|做|进行|给出?|提供|输出|出)?(?:体检|审计|审查|检查|分析|诊断|查看|扫描|报告|建议|方案)/,
];

const diagnostic = /\b(?:audit|check|inspect|review|scan|analys[ei]|analyz|diagnos|assess|report|explain|suggest|propose|help|version)\w*\b|体检|检查|分析|审计|审查|审阅|诊断|扫描|评估|建议|方案|报告|帮助/;
const englishRequest = /(?:^(?:(?:can|could|would) you |i want you to )?|[,.;:!&+] |\b(?:please|kindly|and|then|also) )(?:--|automatically |auto-|auto )?(?:repair|fix|improve|refactor|overhaul|optimi[sz]e|clean up)(?=$|[\s,!;:]|\.(?: |$))/;
const chineseRequest = /(?:^|[\s,、。.;!]|请|帮我|帮忙|全面|自动|直接|并且?|然后|再|后|且|和|顺便|进行|pit-stop|[把将][^,。!?]{1,24}?)(?:修复|修正|修好|改进|改善|重构|优化|整改)(?!方案|建议|计划|思路|方法|了|过|吗|是否|\?)/;
const invocation = /^(?:(?:please )?(?:run|use|start|invoke) |请?(?:帮我)?(?:运行|启动|执行|调用|使用|用)?(?:一次)? *)(?:[$/@]?pit-stop|进站吧?)(?=$|[ ,.:!。])/;
const target = /^(?:(?:on |for )?(?:this |the )?(?:repo|repository|project|codebase|src|lib|app|\.{1,2}|\S*\/\S*))?[.!。]?$/;

// Consent language is an independent veto. A named UI control can be the
// object of the fix, so remove only that noun phrase before looking for it.
function pendingConsent(text) {
  const request = text
    .replace(/\b(?:pending |awaiting )?(?:approval|confirmation|permission|consent|sign[ -]?off) (?:checkbox|button|dialog|page|label|control|screen|form|modal|panel|component|widget|menu|field|icon)\b/g, 'control')
    .replace(/(?:等待|待)?(?:确认|批准|授权|同意)(?:按钮|界面|页面|弹窗|控件|对话框|文本|标签|图标|字段|面板|复选框)/g, '控件');
  if (/\b(?:ask|confirm|consult|check with)(?: me| us)? (?:first|before|prior to)\b/.test(request)) return true;
  const consent = /\b(?:approv(?:e|al)|confirm(?:ation)?|agree(?:ment)?|consent|sign[ -]?off|go[ -]?ahead|permission|review)\b/;
  const condition = /\b(?:if|after|when|once|until|pending|subject to|wait|only with|await|requires?|get|seek|obtain|need|ask for|prior to|before|on my)\b/;
  if (consent.test(request) && condition.test(request)) return true;
  return /(?:等|须|经|征得|得到|取得|需要|先|之前|前要|前请|再|必须|待)/.test(request)
    && /(?:批准|确认|同意|授权|许可|询问|问过我|问我|审核|点头)/.test(request);
}

export function classifyIntent(text) {
  if (typeof text !== 'string' || text.length > 16_384) return 'audit';
  const request = text.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'")
    .replace(/[‐‑‒–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (restriction.some(pattern => pattern.test(request)) || pendingConsent(request)) return 'audit';
  const command = invocation.exec(request);
  const body = command ? request.slice(command[0].length).replace(/^[,: ]*(?:to )?/, '') : request;
  if (englishRequest.test(body.replaceAll('audit-and-fix', 'audit and fix')) || chineseRequest.test(body)) return 'repair';
  if (!command || diagnostic.test(body)) return 'audit';
  return target.test(body.replace(/(?:^| )--max-rounds \d+$/, '')) ? 'repair' : 'audit';
}
