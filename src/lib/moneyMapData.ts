/**
 * 「资金地图」静态科普数据。
 *
 * 纯概念示意图，不代表任何单一经济体，不含实时数值：
 * - 节点 = 社会中钱的「主体」与「存在形式」，r 为概念示意大小（非真实比例）；
 * - 边   = 钱的流动方向与含义，w 为概念中的粗细等级 1-3；
 * - x/y  为 0-1000 × 0-MAP_HEIGHT 逻辑坐标系下的位置，由分区面板 + 等距网格算出
 *   （见下方 PANEL_ANCHORS 与 NODES），要挪节点就改它在 RAW_NODES 里的声明次序；
 *   逻辑坐标不含渲染变换，画布渲染时对 y 做压缩平移，见 MoneyFlowCanvas 的 ty。
 *
 * 分区色只有 tokens.css 的 --mm-* 一份事实来源：canvas 不认 CSS 变量，
 * 由 MoneyFlowCanvas 在主题切换时用 getComputedStyle 解析，这里不重复写死色值。
 */

export type MoneyCategoryId = 'bank' | 'real' | 'gov' | 'fin' | 'asset' | 'cross'

export interface MoneyCategoryMeta {
  id: MoneyCategoryId
  name: string
  /** tokens.css 中的分区色变量名（DOM 直接用，canvas 侧解析后使用） */
  cssVar: string
  desc: string
}

export interface MoneyNode {
  id: string
  name: string
  cat: MoneyCategoryId
  x: number
  y: number
  /** 概念示意半径（px） */
  r: number
  /** 大节点标签放圆心内部，小节点放下方 */
  inside?: boolean
  desc: string
}

export interface MoneyEdge {
  from: string
  to: string
  /** 流动的名字，如「发放工资」 */
  label: string
  /** 概念粗细：1 细 2 中 3 粗 */
  w: 1 | 2 | 3
  desc: string
  /** 曲率。对向两条边取同号即可自然分开（方向相反 → 弯曲方向相反），异号反而会重合 */
  curve?: number
}

export const CATEGORIES: MoneyCategoryMeta[] = [
  { id: 'bank', name: '货币 · 银行', cssVar: '--mm-bank', desc: '钱的源头与管道：央行、商业银行与支付清算网络' },
  { id: 'real', name: '实体经济', cssVar: '--mm-real', desc: '钱最终服务的对象：居民、企业与小店' },
  { id: 'gov', name: '政府财政', cssVar: '--mm-gov', desc: '税收上来、支出下去、发债补缺口' },
  { id: 'fin', name: '金融机构', cssVar: '--mm-fin', desc: '钱的搬运与转换工：基金、保险、养老金、券商' },
  { id: 'asset', name: '资产市场', cssVar: '--mm-asset', desc: '钱的蓄水池：楼市、股市、债市、黄金' },
  { id: 'cross', name: '跨境流动', cssVar: '--mm-cross', desc: '汇率与外汇市场连接国内外的钱' },
]

export const categoryById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as Record<
  MoneyCategoryId,
  MoneyCategoryMeta
>

/* ---------------------------------------------------------------------------
 * 分区面板 + 面板内等距网格
 *
 * 节点坐标不再手写。手工散点在宽画布上必然露出不均间距与大片空白，
 * 所以每个分区改成一块语义矩形，节点按声明顺序在矩形里等距排布：
 * 间距天然均匀，跨区连线自动变短。要调整位置就改 RAW_NODES 的声明次序。
 * ------------------------------------------------------------------------- */

export interface MoneyZonePanel {
  cat: MoneyCategoryId
  /** 分区标题，画在面板左上角 */
  name: string
  x: number
  y: number
  w: number
  h: number
  /** 网格列数，行数由该分区节点数推出 */
  cols: number
}

/** 面板左上角锚点与列数（宽高/行高见下方推导）。列宽按「一行三个中文名」定，
 *  面板高度则由节点数自动推，所以增删节点不会留下空白块。 */
const PANEL_ANCHORS: Omit<MoneyZonePanel, 'h'>[] = [
  { cat: 'bank', name: '货币与银行体系', x: 20, y: 20, w: 330, cols: 3 },
  { cat: 'gov', name: '政府财政', x: 370, y: 20, w: 290, cols: 3 },
  { cat: 'fin', name: '金融机构', x: 370, y: 196, w: 290, cols: 3 },
  { cat: 'asset', name: '资产市场', x: 680, y: 20, w: 300, cols: 2 },
  { cat: 'real', name: '实体经济', x: 20, y: 416, w: 330, cols: 2 },
  { cat: 'cross', name: '跨境流动', x: 370, y: 482, w: 610, cols: 3 },
]

/** 面板顶部留给标题的高度，网格从标题下方起算 */
const TITLE_BAND = 46
/** 单元格高度：直径 84 的大圆 + 下方 11px 标签正好装进 110 */
const CELL_HEIGHT = 110

type RawNode = Omit<MoneyNode, 'x' | 'y'>

/** 声明顺序 = 分区内从左到右、从上到下的阅读顺序 */
const RAW_NODES: RawNode[] = [
  // ---- 货币与银行体系 ----
  {
    id: 'central-bank',
    name: '央行',
    cat: 'bank',
    r: 40,
    inside: true,
    desc: '货币当局：全社会基础货币的唯一源头。印钞、降准、加息、买卖债券，都从这里发起。',
  },
  {
    id: 'commercial-banks',
    name: '商业银行',
    cat: 'bank',
    r: 42,
    inside: true,
    desc: '存贷款的核心枢纽。一边吸收存款，一边发放贷款——贷款发放的瞬间，新的货币就被「派生」出来了。',
  },
  {
    id: 'shadow',
    name: '影子银行 · 理财',
    cat: 'bank',
    r: 20,
    desc: '银行体系之外做类银行业务：信托、券商通道、理财产品。监管的探照灯照不到的角落。',
  },
  {
    id: 'interbank',
    name: '银行间市场',
    cat: 'bank',
    r: 24,
    desc: '银行互相借钱的批发市场，央行公开市场操作的主战场。这里的利率是全社会资金价格的风向标。',
  },
  {
    id: 'cash',
    name: '现金 M0',
    cat: 'bank',
    r: 18,
    desc: '口袋里的纸币硬币。直觉中的「钱」，其实只占全社会货币总量的零头。',
  },
  {
    id: 'payment',
    name: '支付清算网络',
    cat: 'bank',
    r: 20,
    desc: '银行卡、扫码、转账背后的清算系统。它不创造钱，只是日以继夜地搬运存款。',
  },
  {
    id: 'deposits',
    name: '存款 · M2',
    cat: 'bank',
    r: 30,
    inside: true,
    desc: '全社会货币的主体：居民、企业、政府存在银行账户里的钱。广义货币 M2 ≈ 各类存款之和。',
  },
  {
    id: 'informal',
    name: '民间借贷',
    cat: 'bank',
    r: 14,
    desc: '亲友拆借、地下钱庄：监管视线之外的借贷市场，利率更高，风险自担。',
  },
  {
    id: 'consumer-credit',
    name: '信用卡 · 消费金融',
    cat: 'bank',
    r: 16,
    desc: '把未来的收入提前变成今天的购买力：刷卡、分期、消费贷。',
  },

  // ---- 政府财政 ----
  {
    id: 'government',
    name: '财政 · 政府',
    cat: 'gov',
    r: 36,
    inside: true,
    desc: '税收上来、支出下去，缺口靠发债补。政府是经济中最大的单一「花钱者」。',
  },
  {
    id: 'local-gov',
    name: '地方政府 · 城投',
    cat: 'gov',
    r: 20,
    desc: '地方基建的操盘手：卖地收入 + 专项债 + 城投平台融资，三管齐下搞建设。',
  },
  {
    id: 'social-security',
    name: '社保 · 医保基金',
    cat: 'gov',
    r: 22,
    desc: '现收现付：现在上班的人缴的钱，正在发给现在退休的人。人口结构决定它的盈亏。',
  },

  // ---- 资产市场 ----
  {
    id: 'real-estate',
    name: '房地产市场',
    cat: 'asset',
    r: 40,
    inside: true,
    desc: '最大的资产蓄水池：家庭财富的大头、银行最大的抵押品、地方财政的钱袋子，三者深度绑定。',
  },
  {
    id: 'stock',
    name: '股票市场',
    cat: 'asset',
    r: 34,
    desc: '企业的定价机与融资场：二级市场里买卖的是所有权，价格里沸腾的是预期与情绪。',
  },
  {
    id: 'bond',
    name: '债券市场',
    cat: 'asset',
    r: 30,
    inside: true,
    desc: '全社会借据的交易场所，体量远大于股市。国债利率是一切资产定价的锚。',
  },
  {
    id: 'gold',
    name: '黄金',
    cat: 'asset',
    r: 18,
    desc: '不生息、不违约、跨越周期与主权——央行和居民共同的「信任备份」。',
  },
  {
    id: 'futures',
    name: '期货 · 大宗商品',
    cat: 'asset',
    r: 18,
    desc: '石油、铜、粮食的价格发现场：企业来避险，投机者来承担风险。',
  },
  {
    id: 'crypto',
    name: '虚拟资产',
    cat: 'asset',
    r: 15,
    desc: '高波动另类资产：一部分人的信仰，另一部分人的赌场。各国监管态度分化。',
  },

  // ---- 金融机构 ----
  {
    id: 'money-fund',
    name: '货币基金',
    cat: 'fin',
    r: 14,
    desc: '余额宝类产品：把散户的零钱汇成大钱借给银行，随取随用、收益略高于活期。',
  },
  {
    id: 'funds',
    name: '基金 · 资管',
    cat: 'fin',
    r: 24,
    desc: '专业机构代客理财：把钱交给他们，间接持有股票债券，也把择时的难题外包了出去。',
  },
  {
    id: 'broker',
    name: '交易所 · 券商',
    cat: 'fin',
    r: 16,
    desc: '市场的场馆与中介：撮合交易、收取佣金、借出两融杠杆资金。牛市的最大赢家往往是它们。',
  },
  {
    id: 'insurance',
    name: '保险公司',
    cat: 'fin',
    r: 22,
    desc: '保费先收后赔，沉淀成巨大的资金池，转身为市场里最大的长期机构投资者。',
  },
  {
    id: 'pension',
    name: '养老金 · 年金',
    cat: 'fin',
    r: 20,
    desc: '期限最长的钱：为几十年后的退休生活做投资，是市场天生的长期玩家与压舱石。',
  },
  {
    id: 'vcpe',
    name: '创投 · 私募股权',
    cat: 'fin',
    r: 18,
    desc: 'VC/PE 用真金白银换未上市公司的股权，孵化独角兽，退出时收割十倍百倍。',
  },

  // ---- 实体经济 ----
  {
    id: 'households',
    name: '居民部门',
    cat: 'real',
    r: 40,
    inside: true,
    desc: '全社会最终的钱袋：提供劳动换工资，贡献储蓄与消费，也是楼市股市的最终出资人。',
  },
  {
    id: 'enterprises',
    name: '企业部门',
    cat: 'real',
    r: 42,
    inside: true,
    desc: '经济的发动机：雇佣、生产、创新、分红。几乎所有资金的循环最终都要经过这里。',
  },
  {
    id: 'smes',
    name: '小微 · 个体户',
    cat: 'real',
    r: 20,
    desc: '毛细血管经济：夫妻店、小作坊。现金流脆弱，却养活了最多的就业。',
  },

  // ---- 跨境流动 ----
  {
    id: 'fx',
    name: '外汇市场',
    cat: 'cross',
    r: 24,
    desc: '全球最大的市场：货币与货币在这里交换，汇率就是两种货币的相对价格。',
  },
  {
    id: 'overseas',
    name: '全球资本 · 海外',
    cat: 'cross',
    r: 28,
    inside: true,
    desc: '墙外的钱：外资配置、产业转移、美元环流。进来是活水，撤走是风暴。',
  },
  {
    id: 'exporters',
    name: '出口部门',
    cat: 'real',
    r: 22,
    desc: '赚全世界钱的部门：卖货收美元，结汇换本币，是顺差经济体的核心现金流。',
  },
  {
    id: 'reserves',
    name: '外汇储备',
    cat: 'cross',
    r: 20,
    desc: '央行攒下的外币家底：买进外汇、投放本币，是汇率稳定的最后防线。',
  },
]

const countByCat = CATEGORIES.reduce(
  (acc, c) => ({ ...acc, [c.id]: RAW_NODES.filter((n) => n.cat === c.id).length }),
  {} as Record<MoneyCategoryId, number>,
)

/** 面板矩形（画布淡色底 + 标题），高度按该分区节点行数推出，不留内部空白 */
export const ZONE_PANELS: MoneyZonePanel[] = PANEL_ANCHORS.map((p) => ({
  ...p,
  h: TITLE_BAND + Math.ceil(countByCat[p.cat] / p.cols) * CELL_HEIGHT,
}))

/** 分区内第 index 个节点在网格里的中心坐标 */
function gridPosition(panel: MoneyZonePanel, index: number) {
  const cellW = panel.w / panel.cols
  return {
    x: panel.x + cellW * ((index % panel.cols) + 0.5),
    y: panel.y + TITLE_BAND + CELL_HEIGHT * (Math.floor(index / panel.cols) + 0.5),
  }
}

const seen: Partial<Record<MoneyCategoryId, number>> = {}

export const NODES: MoneyNode[] = RAW_NODES.map((n) => {
  const panel = ZONE_PANELS.find((p) => p.cat === n.cat)
  if (!panel) throw new Error(`moneyMapData: 分区 ${n.cat} 缺少面板定义`)
  const index = seen[n.cat] ?? 0
  seen[n.cat] = index + 1
  return { ...n, ...gridPosition(panel, index) }
})

export const EDGES: MoneyEdge[] = [
  // ---- 央行 ↔ 银行体系 ----
  {
    from: 'central-bank',
    to: 'commercial-banks',
    label: '基础货币投放',
    w: 3,
    desc: '降准、MLF、逆回购、再贷款——央行把基础货币注入银行体系，这是每一块钱旅程的起点。',
  },
  {
    from: 'commercial-banks',
    to: 'central-bank',
    label: '缴存准备金',
    w: 2,
    desc: '银行必须把存款的一部分冻结在央行账户：既防挤兑，也扼住信贷扩张的油门。',
  },
  {
    from: 'central-bank',
    to: 'interbank',
    label: '公开市场操作',
    w: 2,
    desc: '逆回购、买卖国债、MLF：央行在这里投放或回收流动性，操作利率就是政策利率的信号枪。',
  },
  {
    from: 'central-bank',
    to: 'bond',
    label: '国债买卖 · 常态化',
    w: 1,
    desc: '2024 年起央行把在二级市场买卖国债变成日常工具：买是投放基础货币，卖是回笼——国债从抵押品升级成央行的方向盘。',
  },
  {
    from: 'central-bank',
    to: 'government',
    label: '结存利润上缴',
    w: 1,
    desc: '印钞不是白印：央行每年把上年结存利润上缴财政，2022 年一次性上缴超 1 万亿元，效果接近一笔定向的财政投放。',
  },
  {
    from: 'commercial-banks',
    to: 'interbank',
    label: '同业拆出',
    w: 1,
    curve: 0.28,
    desc: '有钱的银行把钱借给缺钱的银行，隔夜到七天的价格就是货币市场利率。',
  },
  {
    from: 'interbank',
    to: 'commercial-banks',
    label: '同业拆入',
    w: 1,
    curve: 0.28,
    desc: '缺钱的银行从同业批发资金续命——期限错配玩过头，就是 2013 年「钱荒」的剧本。',
  },
  {
    from: 'commercial-banks',
    to: 'cash',
    label: '提现',
    w: 1,
    desc: '取现把记账的存款变成口袋里的纸币。现金从金库流向全社会的钱包。',
  },
  {
    from: 'commercial-banks',
    to: 'shadow',
    label: '资金出表',
    w: 2,
    desc: '信贷受限时，银行借道信托、券商通道把资金「腾挪」出去，绕开监管指标。',
  },

  // ---- 存款与贷款（货币派生主循环） ----
  {
    from: 'households',
    to: 'deposits',
    label: '居民存款',
    w: 3,
    desc: '工资结余存进银行。全社会绝大多数的钱，都以存款形式趴在银行账户里。',
  },
  {
    from: 'enterprises',
    to: 'deposits',
    label: '企业存款',
    w: 2,
    desc: '收到的货款与利润留存账户，等待再投资、发工资或还债。',
  },
  {
    from: 'deposits',
    to: 'commercial-banks',
    label: '存款转为可贷资金',
    w: 3,
    desc: '派生循环的另一半：存款是银行的负债端燃料，回到银行才能再变成下一笔贷款。这个环转一圈，货币就多一层。',
  },
  {
    from: 'households',
    to: 'shadow',
    label: '申购理财',
    w: 2,
    desc: '存款搬家去追更高收益：居民买理财，钱就顺着通道流进影子体系。',
  },
  {
    from: 'shadow',
    to: 'households',
    label: '到期兑付 · 收益',
    w: 2,
    desc: '理财是有期限的债：产品到期把本金和收益退回居民账户，遇违约时也只能退回一张清算单。',
  },
  {
    from: 'commercial-banks',
    to: 'enterprises',
    label: '发放贷款',
    w: 3,
    desc: '银行「凭空」派生货币：签下贷款合同的一刻，借款人账户里多出一笔全新存款。',
  },
  {
    from: 'enterprises',
    to: 'commercial-banks',
    label: '还本付息',
    w: 2,
    desc: '企业还款同样会消灭一笔存款——派生与回笼是同一个环的两半，利息则沉进银行的息差。',
  },
  {
    from: 'commercial-banks',
    to: 'households',
    label: '房贷 · 经营贷',
    w: 3,
    desc: '对绝大多数家庭，房贷是一生中最大的一笔银行资金流入。',
  },
  {
    from: 'commercial-banks',
    to: 'smes',
    label: '小微信贷',
    w: 1,
    desc: '政策鼓励银行给小微放贷，但单笔小、风险高，「融资难」始终是老大难。',
  },
  {
    from: 'households',
    to: 'commercial-banks',
    label: '还本付息',
    w: 2,
    desc: '归还本金会「消灭」存款（货币回笼），利息则变成银行的利润来源。',
  },
  {
    from: 'shadow',
    to: 'enterprises',
    label: '非标融资',
    w: 2,
    desc: '信托贷款、委托贷款：给拿不到银行贷款的企业输血，利率更高、透明度更低。',
  },
  {
    from: 'shadow',
    to: 'real-estate',
    label: '影子资金入楼市',
    w: 1,
    desc: '资管新规之前，大量理财资金借道通道业务涌入房地产项目。',
  },
  {
    from: 'households',
    to: 'informal',
    label: '民间出借',
    w: 1,
    desc: '银行贷不到、又急用钱时的民间市场：利率高，没有合规保护。',
  },
  {
    from: 'informal',
    to: 'smes',
    label: '高息周转',
    w: 1,
    desc: '小老板的高息救命钱——过桥、倒贷、月息几分的故事都发生在这里。',
  },
  {
    from: 'informal',
    to: 'households',
    label: '还本 · 高息回报',
    w: 1,
    desc: '借出去的钱到期带回远高于银行的利息，风险也全由出借人自己扛——借款人跑路就是血本无归。',
  },

  // ---- 支付 ----
  {
    from: 'households',
    to: 'payment',
    label: '扫码支付',
    w: 2,
    desc: '支付只是搬运存款的管道：钱没有变多，只是换了主人。',
  },
  {
    from: 'payment',
    to: 'enterprises',
    label: '商户收款',
    w: 2,
    desc: '你扫码付出的钱，T+1 结算进入商户账户，消费完成一次闭环。',
  },
  {
    from: 'payment',
    to: 'deposits',
    label: '清算入账户',
    w: 1,
    desc: '所有支付指令最终都只是银行账户之间存款余额的重新登记。',
  },
  {
    from: 'cash',
    to: 'households',
    label: '持现流通',
    w: 1,
    desc: '取出来的现金在钱包与小店之间易手，用不完又存回银行——M0 的一进一出。',
  },

  // ---- 实体循环 ----
  {
    from: 'enterprises',
    to: 'households',
    label: '发放工资',
    w: 3,
    desc: '企业付给员工的购买力凭证——你的工资，是别人的成本。',
  },
  {
    from: 'households',
    to: 'enterprises',
    label: '消费',
    w: 3,
    desc: '循环的发动机：你花的每一块钱，都会变成经济另一环里某人的收入。',
  },
  {
    from: 'households',
    to: 'smes',
    label: '街头消费',
    w: 1,
    desc: '小店和摊贩的现金流，养活最毛细血管的经济。',
  },
  {
    from: 'smes',
    to: 'households',
    label: '个体经营收入',
    w: 1,
    desc: '小生意的利润回到家庭，维持一家人的开销与储蓄。',
  },
  {
    from: 'enterprises',
    to: 'smes',
    label: '账期 · 供应链',
    w: 1,
    desc: '大企业用账期无偿占用上下游资金，中小企业被迫自己垫资运转。',
  },

  // ---- 消费信贷 ----
  {
    from: 'households',
    to: 'consumer-credit',
    label: '刷卡 · 分期',
    w: 1,
    desc: '先用后还：信用卡与消费贷把未来的收入提前变成今天的购买力。',
  },
  {
    from: 'consumer-credit',
    to: 'enterprises',
    label: '商户结算',
    w: 1,
    desc: '刷卡消费的钱经清算网络流向商家，账单留给下个月的自己。',
  },
  {
    from: 'consumer-credit',
    to: 'commercial-banks',
    label: '账单还款 · 分期息费',
    w: 1,
    desc: '账单到期由银行从存款账户扣走：借来的购买力连本带息回到银行体系。',
  },

  // ---- 政府财政 ----
  {
    from: 'enterprises',
    to: 'government',
    label: '缴税',
    w: 3,
    desc: '增值税、企业所得税……政府从循环的每一环抽走一部分，集中再分配。',
  },
  {
    from: 'households',
    to: 'government',
    label: '个人所得税',
    w: 2,
    desc: '工资条上被扣走的那部分进国库；社保缴费另有一条线进社保池。',
  },
  {
    from: 'government',
    to: 'households',
    label: '转移支付 · 补贴',
    w: 2,
    desc: '养老金、医保报销、低保补贴——财政把收上来的钱定向还给特定人群。',
  },
  {
    from: 'government',
    to: 'enterprises',
    label: '政府采购 · 订单',
    w: 2,
    desc: '逆周期调节的主通道：经济越冷，财政花钱越猛，订单流向企业。',
  },
  {
    from: 'government',
    to: 'local-gov',
    label: '转移支付 · 专项债',
    w: 2,
    desc: '中央的钱下沉地方；专项债额度是地方基建的重要弹药。',
  },
  {
    from: 'local-gov',
    to: 'enterprises',
    label: '地方基建支出',
    w: 2,
    desc: '修路、修地铁、建园区——从规划到付款，养活庞大的建筑产业链。',
  },
  {
    from: 'real-estate',
    to: 'local-gov',
    label: '土地出让金',
    w: 3,
    desc: '购房款的很大部分最终以地价进入地方财政——楼市与地方财政之间最粗的一根血管。',
  },
  {
    from: 'real-estate',
    to: 'enterprises',
    label: '房企回款 · 产业链',
    w: 3,
    desc: '扣掉地价与税费，购房款就是房企与整条建筑产业链（水泥、钢铁、家电、装修）的营收与工资来源。',
  },
  {
    from: 'government',
    to: 'bond',
    label: '发行国债',
    w: 3,
    desc: '政府借钱不需要抵押，国债因此成为全市场最核心的安全资产与回购抵押品。',
  },
  {
    from: 'government',
    to: 'stock',
    label: '汇金增持 · 稳市',
    w: 1,
    desc: '财政与国资平台在恐慌时刻直接下场买股票和 ETF：金额不算大，但市场把它读作政策的底线。',
  },
  {
    from: 'stock',
    to: 'government',
    label: '证券交易印花税',
    w: 1,
    desc: '成交即征税、全额归中央：牛市给国库送去的钱，比任何表态都立竿见影。',
  },
  {
    from: 'local-gov',
    to: 'bond',
    label: '地方债 · 城投债',
    w: 2,
    desc: '地方基建的钱一部分直接来自债券市场，城投债的信仰周期常年上演。',
  },
  {
    from: 'households',
    to: 'social-security',
    label: '社保缴费',
    w: 2,
    desc: '现在的缴费者在供养现在的退休者——现收现付制的本质是代际契约。',
  },
  {
    from: 'government',
    to: 'social-security',
    label: '财政补贴',
    w: 1,
    desc: '社保池入不敷出时，财政兜底补缺口。',
  },
  {
    from: 'social-security',
    to: 'households',
    label: '养老金 · 医保支出',
    w: 2,
    desc: '退休金与报销款按月回流家庭——许多老人的消费能力全靠这笔钱。',
  },
  {
    from: 'social-security',
    to: 'stock',
    label: '社保基金入市',
    w: 1,
    desc: '结余里做长期投资的那部分，由理事会委托机构买进股市：钱不多，却是全市场最扛得住浮亏的买方。',
  },

  // ---- 金融机构 / 资管 ----
  {
    from: 'households',
    to: 'funds',
    label: '申购基金',
    w: 2,
    desc: '把钱交给专业机构，间接持有股票债券——也把择时的难题外包了出去。',
  },
  {
    from: 'funds',
    to: 'households',
    label: '赎回 · 分红',
    w: 2,
    desc: '退出时基金按净值把资金还给持有人：牛市里这笔回流很可观，遇到巨额赎回也可能被迫延期。',
  },
  {
    from: 'funds',
    to: 'stock',
    label: '买卖股票',
    w: 2,
    desc: '公募与资管的仓位调拨：机构资金的流向，常常决定板块的估值中枢。',
  },
  {
    from: 'funds',
    to: 'bond',
    label: '买卖债券',
    w: 2,
    desc: '债基与固收+产品是债券市场重要的买方力量。',
  },
  {
    from: 'households',
    to: 'money-fund',
    label: '申购货基',
    w: 1,
    desc: '零钱理财：随取随用、收益略高于活期，把散户的闲钱聚少成多。',
  },
  {
    from: 'money-fund',
    to: 'households',
    label: '赎回 · 每日收益',
    w: 1,
    desc: '货基按日结转收益、随时可取，是居民「活期替代」的那条回流管道。',
  },
  {
    from: 'money-fund',
    to: 'interbank',
    label: '同业存单 · 拆借',
    w: 1,
    desc: '货基把散户的零钱汇成大钱借给银行，一头连着口袋，一头连着银行间市场。',
  },
  {
    from: 'households',
    to: 'insurance',
    label: '缴纳保费',
    w: 2,
    desc: '保费先交后赔，沉淀成巨大的资金池，等待赔付与投资。',
  },
  {
    from: 'insurance',
    to: 'households',
    label: '理赔 · 给付',
    w: 2,
    desc: '保险的另一半：出险赔付、满期与年金给付，资金池再把钱送回居民手里。',
  },
  {
    from: 'insurance',
    to: 'bond',
    label: '险资配债',
    w: 1,
    desc: '保险资金追求长久期稳定收益，是债券市场最重要的压舱型买家。',
  },
  {
    from: 'insurance',
    to: 'stock',
    label: '险资入市',
    w: 1,
    desc: '长期资金入市：买入并持有，市场波动时的稳定器。',
  },
  {
    from: 'enterprises',
    to: 'pension',
    label: '企业年金缴费',
    w: 1,
    desc: '工资之外的第二支柱：企业按比例为员工缴存年金，长期锁定的储蓄。',
  },
  {
    from: 'households',
    to: 'pension',
    label: '个人养老金缴费',
    w: 1,
    desc: '第三支柱：每年上限一万二，自愿缴存、递延纳税，把钱锁到退休才能取。',
  },
  {
    from: 'pension',
    to: 'households',
    label: '退休领取 · 年金给付',
    w: 1,
    desc: '存了二三十年的钱最终回到口袋：退休后按月或一次性领取，养老金才算真正落到居民部门。',
  },
  {
    from: 'pension',
    to: 'stock',
    label: '养老金入市',
    w: 1,
    desc: '期限最长、体量巨大的资金慢慢流入股市，是成熟市场的标志之一。',
  },
  {
    from: 'pension',
    to: 'bond',
    label: '养老金配债',
    w: 1,
    desc: '大部分养老金资产配置在债券上，求稳不求快。',
  },
  {
    from: 'households',
    to: 'vcpe',
    label: '私募募资',
    w: 1,
    desc: '只对合格投资者开放：高净值人群与机构的钱，换取未来的十倍百倍。',
  },
  {
    from: 'vcpe',
    to: 'enterprises',
    label: '股权投资',
    w: 2,
    desc: 'VC/PE 真金白银换初创公司股权——科技创业背后的第一笔大钱往往来自这里。',
  },
  {
    from: 'vcpe',
    to: 'households',
    label: '退出分配',
    w: 1,
    desc: 'IPO 或被并购后变现，本金加收益按约定回到出资人——没有退出，前面都只是账面。',
  },
  {
    from: 'households',
    to: 'stock',
    label: '开户交易',
    w: 2,
    desc: '散户资金入市：情绪化、追涨杀跌，却是市场流动性不可缺少的一部分。',
  },
  {
    from: 'stock',
    to: 'households',
    label: '分红 · 止盈离场',
    w: 1,
    desc: '上市公司分红、大股东减持、散户止盈——钱也会从股市流回口袋。',
  },
  {
    from: 'enterprises',
    to: 'stock',
    label: 'IPO · 增发',
    w: 2,
    desc: '直接融资：股民的钱变成企业的钱，不用还，代价是分享未来的利润。',
  },
  {
    from: 'enterprises',
    to: 'bond',
    label: '发行信用债',
    w: 2,
    desc: '信用好的大企业直接向市场借钱，成本常常低于银行贷款。',
  },
  {
    from: 'households',
    to: 'broker',
    label: '佣金 · 手续费',
    w: 1,
    desc: '每一笔交易都要交过路费——交易的磨损，是少数人的稳定收入。',
  },
  {
    from: 'broker',
    to: 'stock',
    label: '两融杠杆资金',
    w: 1,
    desc: '券商借出融资资金：牛市放大涨幅，熊市放大踩踏。',
  },

  // ---- 资产市场 ----
  {
    from: 'interbank',
    to: 'bond',
    label: '银行间债券交易 · 回购',
    w: 3,
    curve: -0.22,
    desc: '债市的主体就在银行间：银行既是国债和金融债最大的买方，也用债券做回购抵押来借钱。',
  },
  {
    from: 'commercial-banks',
    to: 'bond',
    label: '银行配债',
    w: 3,
    curve: 0.2,
    desc: '记账式国债的六成、地方债的八成以上都趴在商业银行的资产负债表上：债市真正的压舱石不是基金，而是拿你的存款买债的银行。',
  },
  {
    from: 'bond',
    to: 'households',
    label: '到期还本付息',
    w: 1,
    desc: '债券是会兑现的借据：到期后本金与利息回到持有人账户，钱从蓄水池流回口袋。',
  },
  {
    from: 'households',
    to: 'real-estate',
    label: '购房款',
    w: 3,
    desc: '家庭财富的压舱石：往往掏空「六个钱包」的最大单笔支出。',
  },
  {
    from: 'real-estate',
    to: 'households',
    label: '卖房套现',
    w: 1,
    desc: '上涨时纸面财富膨胀，变现落袋才算数——楼市的流动性远比想象中差。',
  },
  {
    from: 'commercial-banks',
    to: 'real-estate',
    label: '按揭 · 开发贷',
    w: 2,
    desc: '房地产是银行最大的信贷场景与抵押品，楼市与银行体系深度绑定。',
  },
  {
    from: 'households',
    to: 'gold',
    label: '买金避险',
    w: 1,
    desc: '黄金不生息，但跨越周期与主权——大妈的金镯子和央行的金条是同一种信仰。',
  },
  {
    from: 'central-bank',
    to: 'gold',
    label: '央行购金',
    w: 1,
    desc: '全球央行连年净买入，黄金正在悄悄地「重新货币化」。',
  },
  {
    from: 'central-bank',
    to: 'broker',
    label: '证金贷款 · 互换便利',
    w: 1,
    curve: 0.24,
    desc: '央行不能直接下场买股票——《央行法》第 23 条的公开市场操作只到国债、政府债券、金融债券与外汇。但 2015 年的证金公司专项贷款、2024 年的 SFISF 互换便利（券商基金保险拿股票 ETF 抵押换出国债，换到的钱只能回头买股票），都是绕开这条红线的间接供血。',
  },
  {
    from: 'gold',
    to: 'households',
    label: '卖金变现',
    w: 1,
    desc: '金店回购、纸金赎回：避险资产也要靠卖出才变回能花的钱。',
  },
  {
    from: 'households',
    to: 'crypto',
    label: '投机资金',
    w: 1,
    desc: '高波动的另类配置：暴富神话与归零故事轮流上演。',
  },
  {
    from: 'crypto',
    to: 'households',
    label: '出金变现',
    w: 1,
    desc: '兑换回法币的那一步叫「出金」——能不能顺利出金，是这类资产最大的隐性风险。',
  },
  {
    from: 'enterprises',
    to: 'futures',
    label: '套期保值',
    w: 1,
    desc: '航空公司锁油价、粮企锁豆价——把价格波动的风险转移给愿意承担的人。',
  },
  {
    from: 'funds',
    to: 'futures',
    label: '投机 · 策略资金',
    w: 1,
    desc: 'CTA 与量化策略在大宗商品上追逐趋势与价差，为套保者提供对手盘。',
  },
  {
    from: 'futures',
    to: 'funds',
    label: '保证金退回 · 盈亏',
    w: 1,
    desc: '期货是保证金市场：策略平仓后保证金与盈亏结算回产品账户，亏损也在这一步真正落袋。',
  },
  {
    from: 'futures',
    to: 'enterprises',
    label: '套保盈亏结算',
    w: 1,
    desc: '价格波动时保证金与盈亏每日结算回企业：避险不是买一次，而是持续现金流。',
  },

  // ---- 跨境 ----
  {
    from: 'overseas',
    to: 'exporters',
    label: '出口订单 · 外商付款',
    w: 2,
    desc: '外国买家下单并付美元，这是出口部门一切现金流的起点。',
  },
  {
    from: 'enterprises',
    to: 'exporters',
    label: '组织出口生产',
    w: 1,
    desc: '接单、采购、报关、发货：工厂与贸易团队把产能变成外汇收入。',
  },
  {
    from: 'exporters',
    to: 'fx',
    label: '出口收汇',
    w: 2,
    desc: '卖货给全世界，赚回美元——顺差经济体的核心现金流。',
  },
  {
    from: 'fx',
    to: 'enterprises',
    label: '结汇入账',
    w: 2,
    desc: '美元换成人民币进入企业账户；历史上外汇占款曾是基础货币投放的主渠道。',
  },
  {
    from: 'enterprises',
    to: 'fx',
    label: '进口购汇',
    w: 2,
    desc: '买石油、芯片、大豆要付美元：企业拿人民币换汇出境，是结汇的镜像方向。',
  },
  {
    from: 'fx',
    to: 'reserves',
    label: '央行买汇',
    w: 1,
    desc: '央行买进外汇、投放本币，攒下全球最大的外汇储备。',
  },
  {
    from: 'reserves',
    to: 'fx',
    label: '抛美元稳汇率',
    w: 1,
    curve: 0.28,
    desc: '本币承压时反向操作：卖出外汇买回本币，家底就是这么花出去的。',
  },
  {
    from: 'households',
    to: 'fx',
    label: '购汇换汇',
    w: 1,
    desc: '每人每年 5 万美元便利化额度：留学旅游之外，也有人悄悄配置美元资产。',
  },
  {
    from: 'overseas',
    to: 'stock',
    label: '外资买股',
    w: 2,
    desc: '全球资本配置本地资产：进来是活水，大进大出之间也放大市场波动。',
  },
  {
    from: 'overseas',
    to: 'bond',
    label: '外资买债',
    w: 1,
    desc: '境外机构增持本币债券，是对汇率与利率的长期投票。',
  },
  {
    from: 'overseas',
    to: 'vcpe',
    label: '外资 PE',
    w: 1,
    desc: '美元基金的一级市场投资：孵化企业，也把退出变现寄托在境外上市上。',
  },
  {
    from: 'enterprises',
    to: 'overseas',
    label: '对外直接投资',
    w: 1,
    desc: '产能出海、并购海外资产——钱开始走向全世界。',
  },
]


/** 逻辑画布尺寸（节点布局实际用到 y≈700，留出标签与图例空间） */
export const MAP_WIDTH = 1000
export const MAP_HEIGHT = 720

export const nodeById = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<string, MoneyNode>
