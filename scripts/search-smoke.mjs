


import assert from 'node:assert/strict';
import {
  buildFtsMatchQuery,
  parseTimeConstraint,
  applyTimeConstraint,
  prioritizeByTimeConstraint,
  hasCurrentSemesterHit,
  describeCurrentTime,
  filterByRelevance,
  mergeScopeFirst,
  toParentLookupKey,
  sanitizeConstraintTerms,
  resolveConstraintTerms,
  isFuzzyRecencyQuery
} from '../functions/utils.js';

const NOW = '2026/10/25 05:00:00';
let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, message: error.message });
  }
}

let seq = 0;
const file = (name, key) => ({ id: ++seq, name, key, is_directory: 0 });
const dir = (key, name) => ({ id: ++seq, name: name || key.split('/').filter(Boolean).pop(), key: `${key}/`, is_directory: 1 });


const XS = {
  '2025-2026-1': [
    file('2025-2026-1 形策PPT.pdf', '0.课程资料/形势与政策/2025-2026-1/2025-2026-1 形策PPT.pdf'),
    file('【毫厘】2025-2026-1 形式与政策-精简版本.pdf', '0.课程资料/形势与政策/2025-2026-1/【毫厘】2025-2026-1 形式与政策-精简版本.pdf')
  ],
  '2025-2026-2': [
    file('2025-2026-2 形势与政策 复习题.pdf', '0.课程资料/形势与政策/2025-2026-2/2025-2026-2 形势与政策 复习题.pdf'),
    file('2025-2026-2 形势与政策 客观题.pdf', '0.课程资料/形势与政策/2025-2026-2/2025-2026-2 形势与政策 客观题.pdf')
  ],
  '2026-2027-1': [
    file('2026-2027-1 形势与政策 PPT汇总.pdf', '0.课程资料/形势与政策/2026-2027-1/2026-2027-1 形势与政策 PPT汇总.pdf')
  ]
};
const xsAll = Object.values(XS).flat();


const GS_FINAL = [
  '2019-2020-1-高等数学A上（A卷）试题及解析【CWA】.pdf',
  '2023-2024-1-高等数学A上（A卷）试题及解析【CWA】.pdf',
  '2024-2025-1-高等数学A上（A卷）试题及解析【CWA】.pdf',
  '2024-2025-1-高等数学A上（A卷）双语 试题及解析（译）【CWA】.pdf',
  '2025-2026-1-高等数学A上（A卷）试题及解析【CWA】.pdf'
].map(name => file(name, `0.课程资料/高等数学A/2.高等数学A上期末真题/${name}`));


test('解析「2026第二学期」为自然年第二学期', () => {
  const parsed = parseTimeConstraint('2026', '请问有这学期的形式与政策资料吗，2026第二学期的', NOW);
  assert.equal(parsed.semester, 2);
  assert.deepEqual(parsed.years, [2026]);
});

test('显式学期优先于「这学期」', () => {
  assert.equal(parseTimeConstraint('2026', '这学期的，2026第二学期的', NOW).semester, 2);
});

test('只有「这学期」时按 10 月推成第 1 学期', () => {
  assert.equal(parseTimeConstraint('2026', '这学期的形势与政策', NOW).semester, 1);
});

test('无年份无学期返回 null', () => {
  assert.equal(parseTimeConstraint('张', '张老师的线代课件', NOW), null);
});


test('2026 第二学期只留 2025-2026-2', () => {
  const kept = applyTimeConstraint(xsAll, '2026', '2026第二学期', NOW);
  assert.deepEqual(kept.map(row => row.name).sort(), [
    '2025-2026-2 形势与政策 复习题.pdf',
    '2025-2026-2 形势与政策 客观题.pdf'
  ].sort());
});

test('2026 第一学期留两个 -1 学期', () => {
  const kept = applyTimeConstraint(xsAll, '2026', '2026第一学期', NOW);
  assert.equal(kept.length, 3);
  assert.ok(kept.every(row => row.key.includes('-1')));
});

test('只写 2026 保留所有覆盖该年的学年', () => {
  const kept = applyTimeConstraint(xsAll, '2026', '2026年的形势与政策', NOW);
  assert.equal(kept.length, xsAll.length);
});

test('严格口径筛空时回退宽松口径', () => {
  const rows = [file('2026-2027-2 形势与政策.pdf', '0.课程资料/形势与政策/2026-2027-2/2026-2027-2 形势与政策.pdf')];
  const kept = applyTimeConstraint(rows, '2026', '2026第二学期', NOW);
  assert.equal(kept && kept.length, 1, '宽松回退应保留覆盖 2026 的第 2 学期文件');
});

test('年份完全不覆盖时返回 null', () => {
  assert.equal(applyTimeConstraint(xsAll, '2021', '2021第二学期', NOW), null);
});

test('老师名不触发时间过滤', () => {
  assert.equal(applyTimeConstraint(xsAll, '张', '张老师的资料', NOW).length, xsAll.length);
});

test('无学年标记的文件在指定学期时被排除', () => {
  const rows = [file('空白论文纸(1).pdf', '0.课程资料/形势与政策/空白论文纸(1).pdf')];
  assert.equal(applyTimeConstraint(rows, '2026', '2026第二学期', NOW), null);
});


test('目录名无年份时按子项筛年份', () => {
  const kept = applyTimeConstraint(GS_FINAL, '2024', '2024年的高数上期末试卷', NOW);
  assert.deepEqual(kept.map(row => row.name).sort(), [
    '2023-2024-1-高等数学A上（A卷）试题及解析【CWA】.pdf',
    '2024-2025-1-高等数学A上（A卷）双语 试题及解析（译）【CWA】.pdf',
    '2024-2025-1-高等数学A上（A卷）试题及解析【CWA】.pdf'
  ]);
});

test('目录名无年份 + 第二学期且全是 -1 时筛空', () => {
  assert.equal(applyTimeConstraint(GS_FINAL, '2024', '2024第二学期', NOW), null);
});


test('中文 AND 用空格连接', () => {
  assert.equal(buildFtsMatchQuery('高数'), '高 数');
  assert.equal(buildFtsMatchQuery('小雅答答答脚本'), '小 雅 答 答 答 脚 本');
});

test('中文 OR 用 OR 连接', () => {
  assert.equal(buildFtsMatchQuery('高数', 'OR'), '高 OR 数');
});

test('ASCII 词保持 phrase，OR 模式不重复', () => {
  assert.equal(buildFtsMatchQuery('2024'), '"2 0 2 4"');
  assert.equal(buildFtsMatchQuery('2024', 'OR'), buildFtsMatchQuery('2024'));
});


test('目录级合并补齐 relevance，避免二次过滤被清空', () => {
  const scope = {
    mode: 'directory',
    path: '0.课程资料/形势与政策/2025-2026-2',
    directory: dir('0.课程资料/形势与政策/2025-2026-2'),
    children: XS['2025-2026-2']
  };
  const merged = mergeScopeFirst(scope, []);
  assert.equal(merged.length, 3);
  assert.ok(merged.every(row => Number(row.relevance) > 0));
  assert.equal(filterByRelevance(merged).length, 3);
});

test('无年份目录返回 directory=null 时不回捞原始结果', () => {
  const scope = {
    mode: 'directory',
    path: '0.课程资料/高等数学A/2.高等数学A上期末真题',
    directory: null,
    children: [GS_FINAL[3]]
  };
  const merged = mergeScopeFirst(scope, GS_FINAL);
  assert.deepEqual(merged.map(row => row.name), [GS_FINAL[3].name]);
});

test('文件名级合并保留命中项的原始分数', () => {
  const base = XS['2025-2026-2'].map((row, i) => ({ ...row, relevance: 0.5 + i * 0.1, similarity_score: 0.5 + i * 0.1 }));
  const scope = { mode: 'name', matchedIds: [base[0].id], files: [] };
  const merged = mergeScopeFirst(scope, base);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].relevance, 0.5);
});


test('兄弟目录查询补回尾斜杠', () => {
  assert.equal(toParentLookupKey('0.课程资料/形势与政策'), '0.课程资料/形势与政策/');
  assert.equal(toParentLookupKey('0.课程资料/形势与政策/'), '0.课程资料/形势与政策/');
  assert.equal(toParentLookupKey(''), '');
  assert.equal(toParentLookupKey(null), '');
});


test('描述性时间词不进入字面检索', () => {
  assert.deepEqual(sanitizeConstraintTerms(['2026', '第二学期']), ['2026']);
  assert.deepEqual(sanitizeConstraintTerms(['这学期']), []);
  assert.deepEqual(sanitizeConstraintTerms(['今年', '上半年']), []);
  assert.deepEqual(sanitizeConstraintTerms(['2026上半年']), ['2026']);
  assert.deepEqual(sanitizeConstraintTerms(['2026第二学期']), ['2026']);
  assert.deepEqual(sanitizeConstraintTerms(['张', '2024']), ['张', '2024']);
});

test('resolveConstraintTerms 由代码自动换算相对时间与学期标签', () => {
  assert.deepEqual(resolveConstraintTerms(['这学期'], '这学期的形势与政策', NOW), ['2026-2027-1']);
  assert.deepEqual(resolveConstraintTerms([], '这学期的形势与政策', NOW), ['2026-2027-1']);
  assert.deepEqual(resolveConstraintTerms(['上个学期'], '上个学期的形势与政策', NOW), ['2025-2026-2']);
  assert.deepEqual(resolveConstraintTerms(['今年上半年'], '今年上半年的形势与政策', NOW), ['2025-2026-2']);
  assert.deepEqual(resolveConstraintTerms(['今年下半年'], '今年下半年的形势与政策', NOW), ['2026-2027-1']);
  assert.deepEqual(resolveConstraintTerms(['前年'], '前年的毛概', NOW), ['2024']);
  assert.deepEqual(resolveConstraintTerms(['去年'], '去年的高数', NOW), ['2025']);
  assert.deepEqual(resolveConstraintTerms(['今年'], '今年的形势与政策', NOW), ['2026']);
  assert.deepEqual(resolveConstraintTerms(['张', '这学期'], '张老师这学期的线代', NOW), ['张', '2026-2027-1']);
  assert.deepEqual(resolveConstraintTerms(['2026第二学期'], '2026第二学期', NOW), ['2026']);
  assert.deepEqual(resolveConstraintTerms(['张'], '张老师的线代课件', NOW), ['张']);
  assert.deepEqual(resolveConstraintTerms(['大二上学期'], '大二上学期的物理', NOW), []);
  assert.deepEqual(resolveConstraintTerms(['下个学期'], '下个学期的毛概', NOW), ['2026-2027-2']);
});

test('边界场景：模糊近期词不进字面直查、不误杀课程名、按新近度排序', () => {
  assert.deepEqual(sanitizeConstraintTerms(['最近几个学期', '近几年', '近两年', '最新', '近期', '往年', '历年', '最近 2 个学期']), []);
  assert.deepEqual(sanitizeConstraintTerms(['近现代史', '近代史', '新闻学', '春秋']), ['近现代史', '近代史', '新闻学', '春秋']);
  assert.equal(isFuzzyRecencyQuery('最近几个学期', '最近几个学期的形势与政策'), true);
  assert.equal(isFuzzyRecencyQuery('近几年', '近几年的工程制图A期末原题'), true);
  assert.equal(isFuzzyRecencyQuery('', '中国近现代史纲要'), false);
  assert.equal(isFuzzyRecencyQuery('张', '张老师的线代课件'), false);

  const shuffled = [
    file('空白资料.pdf', '0.课程资料/形势与政策/空白资料.pdf'),
    XS['2025-2026-1'][0],
    XS['2026-2027-1'][0],
    XS['2025-2026-2'][0]
  ];
  const sorted = prioritizeByTimeConstraint(shuffled, '最近几个学期', '最近几个学期的形势与政策', NOW);
  assert.deepEqual(sorted.map(r => r.name), [
    '2026-2027-1 形势与政策 PPT汇总.pdf',
    '2025-2026-2 形势与政策 复习题.pdf',
    '2025-2026-1 形策PPT.pdf',
    '空白资料.pdf'
  ]);
});

test('边界场景：多时间词不 AND 进字面查询，1 月跨年学期正确换算', () => {
  assert.deepEqual(resolveConstraintTerms(['今年', '去年'], '今年和去年的高数', NOW), []);
  assert.deepEqual(resolveConstraintTerms(['张', '今年', '去年'], '张老师今年和去年的高数', NOW), ['张']);
  assert.deepEqual(resolveConstraintTerms(['2025-2026-1', '2025-2026-2'], '这两个学期', NOW), []);

  const JAN_NOW = '2027/01/15 10:00:00';
  assert.deepEqual(resolveConstraintTerms(['这学期'], '这学期的形势与政策', JAN_NOW), ['2026-2027-1']);
  assert.deepEqual(resolveConstraintTerms(['上个学期'], '上个学期的形势与政策', JAN_NOW), ['2025-2026-2']);
  assert.deepEqual(resolveConstraintTerms(['下个学期'], '下个学期的形势与政策', JAN_NOW), ['2026-2027-2']);
});

test('相对时间不带四位年份也能解析，且「这学期」精确锁定当前学期', () => {
  const parsedThisTerm = parseTimeConstraint('', '这学期的形势与政策', NOW);
  assert.ok(parsedThisTerm);
  assert.equal(parsedThisTerm.semester, 1);
  assert.deepEqual(parsedThisTerm.explicitTerms, [{ start: 2026, end: 2027, semester: 1 }]);

  const keptThisTerm = applyTimeConstraint(xsAll, '2026', '这学期的形势与政策', NOW);
  assert.deepEqual(keptThisTerm.map(r => r.name), ['2026-2027-1 形势与政策 PPT汇总.pdf']);

  const parsedPrevTerm = parseTimeConstraint('', '上个学期的形势与政策', NOW);
  assert.deepEqual(parsedPrevTerm.explicitTerms, [{ start: 2025, end: 2026, semester: 2 }]);
});

test('「今年的」在秋季(10月/12月)排除去年秋与明年春，并将当前学期排在最前', () => {
  const withNextSpring = [
    ...xsAll,
    file('2026-2027-2 形势与政策.pdf', '0.课程资料/形势与政策/2026-2027-2/2026-2027-2 形势与政策.pdf')
  ];
  const kept = applyTimeConstraint(withNextSpring, '2026', '今年的形势与政策资料', NOW);
  assert.deepEqual(kept.map(r => r.name).sort(), [
    '2025-2026-2 形势与政策 复习题.pdf',
    '2025-2026-2 形势与政策 客观题.pdf',
    '2026-2027-1 形势与政策 PPT汇总.pdf'
  ].sort());

  const prioritized = prioritizeByTimeConstraint(kept, '2026', '今年的形势与政策资料', NOW);
  assert.equal(prioritized[0].name, '2026-2027-1 形势与政策 PPT汇总.pdf');
});

test('「今年上半年」「今年下半年」「去年」「前年」精准解析', () => {
  const firstHalf = applyTimeConstraint(xsAll, '', '今年上半年的形势与政策', NOW);
  assert.equal(firstHalf.length, 2);
  assert.ok(firstHalf.every(r => r.key.includes('2025-2026-2')));

  const secondHalf = applyTimeConstraint(xsAll, '', '今年下半年的形势与政策', NOW);
  assert.deepEqual(secondHalf.map(r => r.name), ['2026-2027-1 形势与政策 PPT汇总.pdf']);

  const lastYear = applyTimeConstraint(GS_FINAL, '', '去年的高数真题', NOW);
  assert.ok(lastYear.some(r => r.name.includes('2024-2025-1')));
  assert.ok(lastYear.some(r => r.name.includes('2025-2026-1')));
  assert.ok(!lastYear.some(r => r.name.includes('2023-2024-1')));

  assert.ok(describeCurrentTime(NOW).includes('当前学期：2026-2027-1'));
});

test('12月问「今年毛概」不把去年秋 2025-2026-1 当作命中，且未命中当前学期时继续触发语义检索', () => {
  const DEC_NOW = '2026/12/06 21:57:00';
  const oldAutumnOnly = [
    file('2025-2026-1 毛概主观题.pdf', '0.课程资料/毛泽东思想和中国特色社会主义理论体系概论/2025-2026-1 毛概主观题.pdf')
  ];
  assert.equal(applyTimeConstraint(oldAutumnOnly, '2026', '求今年毛概的复习资料', DEC_NOW), null);
  assert.equal(hasCurrentSemesterHit(XS['2025-2026-2'], '2026', '求今年毛概的复习资料', DEC_NOW), false);
  assert.equal(hasCurrentSemesterHit(XS['2026-2027-1'], '2026', '求今年毛概的复习资料', DEC_NOW), true);
});


test('多课程场景关闭相对阈值', () => {
  const rows = [{ relevance: 0.9 }, { relevance: 0.35 }];
  assert.equal(filterByRelevance(rows).length, 1);
  assert.equal(filterByRelevance(rows, { relativeRatio: 0 }).length, 2);
});


if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} 项失败 / ${passed + failures.length} 项`);
  for (const item of failures) {
    console.error(`  - ${item.name}\n    ${item.message}`);
  }
  process.exit(1);
}
console.log(`✓ 检索链路冒烟测试全部通过（${passed} 项）`);
