/*
 * 组会 PPT 的规矩：结构、每页的版式、图示区能放什么、字数、配色。
 * 这一段（SLIDE_GUIDE）是「组会 PPT」这个内置 skill 的一部分（见 Skills.ts），
 * 程序自己生成汇报时也原样交给 AI；字数、条数、配色程序照这里的数卡住，说明里的数字由这些常量生成。
 */

/** PPT 可选的主色：整份只用一个。soft 是同色的浅底，给流程框、要点卡片、表格的隔行垫底 */
export const SLIDE_PALETTES = {
  crimson: { name: "深红", accent: "A51C30", soft: "F8ECEE" },
  navy: { name: "藏青", accent: "1B3A6B", soft: "E9EEF6" },
  forest: { name: "墨绿", accent: "21603F", soft: "E8F2EC" },
  teal: { name: "青灰", accent: "15616A", soft: "E4F0F1" },
  indigo: { name: "靛紫", accent: "45408E", soft: "ECEBF7" },
  graphite: { name: "石墨灰", accent: "37465A", soft: "EBEEF2" },
} as const;

export type SlidePaletteId = keyof typeof SLIDE_PALETTES;

/**
 * 页面上每样文字的字数：say 是说明里让 AI 守的，max 是程序认的上限（超了先让 AI 改，再超就截短）。
 * 一个汉字算 1，英文字母和数字算半个。max 是照版面量出来的：到了 max 也不会出框。
 */
export const SLIDE_LIMITS = {
  title: { say: 20, max: 28 },
  chapter: { say: 10, max: 14 },
  lead: { say: 30, max: 34 },
  caption: { say: 20, max: 24 },
  stepTitle: { say: 8, max: 10 },
  stepDetail: { say: 18, max: 22 },
  branch: { say: 8, max: 9 },
  leaf: { say: 8, max: 9 },
  layerTitle: { say: 8, max: 9 },
  layerDetail: { say: 24, max: 28 },
  cycleDetail: { say: 10, max: 12 },
  center: { say: 6, max: 8 },
  header: { say: 8, max: 10 },
  cell: { say: 10, max: 11 },
  metricValue: { say: 8, max: 10 },
  metricLabel: { say: 12, max: 14 },
  pointTitle: { say: 12, max: 14 },
  pointDetail: { say: 30, max: 36 },
} as const;

export type SlideLimit = keyof typeof SLIDE_LIMITS;

/** 图示区里每样东西最少、最多几个 */
export const SLIDE_COUNTS = {
  images: { min: 1, max: 2 },
  steps: { min: 2, max: 5 },
  branches: { min: 2, max: 4 },
  leaves: { min: 0, max: 3 },
  layers: { min: 2, max: 4 },
  cycle: { min: 3, max: 5 },
  columns: { min: 2, max: 4 },
  rows: { min: 2, max: 5 },
  metrics: { min: 1, max: 3 },
  points: { min: 2, max: 4 },
} as const;

/** 目录最多几章、正文最多几页 */
export const SLIDE_MAX_CHAPTERS = 6;
export const SLIDE_MAX_PAGES = 16;

const say = (key: SlideLimit) => SLIDE_LIMITS[key].say;
const some = (key: keyof typeof SLIDE_COUNTS) => `${SLIDE_COUNTS[key].min}–${SLIDE_COUNTS[key].max}`;

/** PPT 怎么写：程序生成汇报时交给 AI 的就是这一段，「组会 PPT」skill 里也有 */
export const SLIDE_GUIDE = [
  "## PPT 的规矩",
  "",
  "PPT 的版式是程序定的，AI 只写内容：照下面的规矩写，程序会核对字数和条数。",
  "",
  "### 结构",
  "",
  `- 封面 → 目录 → 正文 → 结尾（程序自己加）。目录 3–5 章，最多 ${SLIDE_MAX_CHAPTERS} 章，每章的名字不超过 ${say("chapter")} 个字；正文每一页都归在一章下，按目录的顺序排。`,
  "- 组会常用的章节：本周进展、实验结果、问题与分析、下一步计划。照材料取舍、改名，没有材料的章节不要硬凑。",
  "- 一页只讲清楚一件事：一个实验的效果、方法的一个步骤、想法的一个方面。一件事一页讲不完就拆成两页，不要挤在一页；宁可多一页，不要一页讲两件事。",
  `- 正文 6–12 页为宜，最多 ${SLIDE_MAX_PAGES} 页；一页讲 1–2 分钟。材料少就少做几页。`,
  "",
  "### 每一页的版式",
  "",
  "- 左上是标题：这一页所属章节的名字，和目录对应。标题下面一条主色的横线，右上角一排小格标出讲到第几章。",
  `- 横线下是 1–2 句导语，每句不超过 ${say("lead")} 个字。第一句说这一页的结论，例如「换成 B 损失后，测试集误差降了 12%」，不要写成「实验结果」这样的题目；第二句可选，补一句依据或者限定条件。`,
  "- 导语下面一大块是图示区，用来支撑导语，八种里选一种。除了第一种，都是程序照稿子画出来的：",
  `  - 图（image）：实验曲线、结果对比、结构图、论文里的图。最多 ${SLIDE_COUNTS.images.max} 张，两张时左右并排做对比；每张可以配一句不超过 ${say("caption")} 个字的图注。`,
  `  - 流程（flow）：${some("steps")} 步，有先后。每步一个不超过 ${say("stepTitle")} 个字的名字，可以加一句不超过 ${say("stepDetail")} 个字的说明。讲方法、实验步骤、数据怎么一步步处理时用。`,
  `  - 分支（tree）：一个主题分出 ${some("branches")} 支，主题和每一支的名字不超过 ${say("branch")} 个字；每支下面可以列最多 ${SLIDE_COUNTS.leaves.max} 条，每条不超过 ${say("leaf")} 个字。讲分类、方案怎么拆、白板上一张卡片连出去的几支时用。`,
  `  - 层次（layers）：${some("layers")} 层，从上到下。每层一个不超过 ${say("layerTitle")} 个字的名字，可以加一句不超过 ${say("layerDetail")} 个字的说明。讲系统架构、软硬件各层、模型的几级结构时用。`,
  `  - 闭环（cycle）：${some("cycle")} 步，首尾相接。每步一个不超过 ${say("stepTitle")} 个字的名字，可以加一句不超过 ${say("cycleDetail")} 个字的说明；中间可以写一个不超过 ${say("center")} 个字的名字。讲迭代、反馈、「训练—评估—调整」这类循环时用。`,
  `  - 对比表（table）：${some("columns")} 列、${some("rows")} 行，第一行是表头（每格不超过 ${say("header")} 个字），第一列是比的对象或者维度，每格不超过 ${say("cell")} 个字。几种方法、几个数据集、算法和硬件实测放在一起比时用。`,
  `  - 数字（metrics）：${some("metrics")} 个关键指标，数值不超过 ${say("metricValue")} 个字符，配一句不超过 ${say("metricLabel")} 个字的说明。一页就为了亮出一两个数时用，数字必须是材料里有的。`,
  `  - 要点（points）：${some("points")} 条，每条一个不超过 ${say("pointTitle")} 个字的小标题，可以加一句不超过 ${say("pointDetail")} 个字的说明。上面几种都不合适时才用。`,
  "- 右下角是页码。",
  "",
  "### 构图",
  "",
  "- 多图少字。可用图片里有能说明这一页的图，就用图；看图就能懂的，导语不要再复述图里的内容。",
  "- 两张图对比（改前和改后、方法 A 和方法 B）左右并排，图注写清各是什么。",
  "- 没有合适的图，不等于只能写要点：内容有先后就画流程，有从属就画分支，有上下层就画层次，会循环就画闭环，要比较就画对比表。",
  "- 画出来的关系必须是材料里有的（谁先谁后、谁分出谁、谁和谁比）：白板上的连线、分组、卡片里写的步骤都算。不能为了好看编一个结构。",
  "- 连续几页不要都用同一种图示；整份里要点页不超过三分之一。",
  "- 页面上不放成段的文字。要口头讲的细节、数字的来龙去脉写进这一页的讲稿（备注），不放在页面上；出处也不放在页面上。",
  "- 屏幕上的字不小于 16 号。字放不下就删字或者拆页，不要缩小字号。",
  "",
  "### 配色",
  "",
  "- 封面、目录的侧栏和结尾页是主色的底，正文是白底、深灰的字。主色只用在标题前的方块、横线、项目符号、图示的框和关键数字上。",
  `- 可选的主色：${Object.values(SLIDE_PALETTES)
    .map(({ name, accent }) => `${name} #${accent}`)
    .join("、")}。照课题和场合挑一个，整份 PPT 只用这一个。`,
  "- 不用渐变、阴影、花边和装饰图；一页上的颜色不超过主色、深灰和主色的浅底三种。",
].join("\n");
