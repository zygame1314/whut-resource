import assert from 'node:assert/strict';
import {
  hybridSearch,
  buildFtsMatchQuery,
  generateEmbeddings,
  rerankResults
} from '../functions/utils.js';

const EXPECTED_COLUMNS = [
  'id',
  'name',
  'key',
  'parent_path',
  'is_directory',
  'is_link',
  'link_url',
  'description',
  'contentType',
  'size',
  'downloads',
  'likes',
  'uploaded',
  'uploader_id'
];

const FIXTURE_FILES = [
  {
    id: 1,
    name: '2025-2026-1 高等数学A上 期末真题.pdf',
    key: '0.课程资料/高等数学A/2025-2026-1 高等数学A上 期末真题.pdf',
    parent_path: '0.课程资料/高等数学A/',
    is_directory: 0,
    is_link: 0,
    link_url: null,
    description: '高数上期末真题含解析',
    contentType: 'application/pdf',
    size: 102400,
    downloads: 120,
    likes: 35,
    uploaded: '2025-12-20 10:00:00',
    uploader_id: 7
  },
  {
    id: 2,
    name: '高等数学A 复习提纲.pdf',
    key: '0.课程资料/高等数学A/高等数学A 复习提纲.pdf',
    parent_path: '0.课程资料/高等数学A/',
    is_directory: 0,
    is_link: 0,
    link_url: null,
    description: '重点公式总结',
    contentType: 'application/pdf',
    size: 51200,
    downloads: 88,
    likes: 19,
    uploaded: '2025-11-15 08:30:00',
    uploader_id: 12
  },
  {
    id: 3,
    name: '高等数学A 课件合集',
    key: '0.课程资料/高等数学A/高等数学A 课件合集/',
    parent_path: '0.课程资料/高等数学A/',
    is_directory: 1,
    is_link: 0,
    link_url: null,
    description: '全套PPT课件',
    contentType: null,
    size: 0,
    downloads: 40,
    likes: 10,
    uploaded: '2025-09-01 09:00:00',
    uploader_id: 3
  },
  {
    id: 4,
    name: '微积分 习题册详解.pdf',
    key: '0.课程资料/高等数学A/微积分 习题册详解.pdf',
    parent_path: '0.课程资料/高等数学A/',
    is_directory: 0,
    is_link: 1,
    link_url: 'https://example.com/calculus',
    description: '高数同步练习',
    contentType: 'application/pdf',
    size: 204800,
    downloads: 64,
    likes: 22,
    uploaded: '2025-10-10 14:20:00',
    uploader_id: 9
  },
  {
    id: 5,
    name: '线性代数 历年真题.pdf',
    key: '0.课程资料/线性代数/线性代数 历年真题.pdf',
    parent_path: '0.课程资料/线性代数/',
    is_directory: 0,
    is_link: 0,
    link_url: null,
    description: '线代真题',
    contentType: 'application/pdf',
    size: 81920,
    downloads: 50,
    likes: 15,
    uploaded: '2025-06-05 11:00:00',
    uploader_id: 5
  }
];

const FILE_BY_ID = new Map(FIXTURE_FILES.map(row => [row.id, row]));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function projectRow(row, sql) {
  const match = sql.match(/SELECT\s+([\s\S]+?)\s+FROM/i);
  if (!match) return { ...row };
  const cols = match[1]
    .split(',')
    .map(c => c.trim().replace(/^f\./, ''));
  const out = {};
  for (const col of cols) {
    out[col] = row[col];
  }
  return out;
}

function createMockEnv({
  embedHandler,
  rerankHandler,
  ftsHandler,
  vectorMatches = [],
  vectorError = null,
  ftsError = null
} = {}) {
  const stats = {
    ftsQueries: [],
    hydrationQueries: [],
    totalD1RowsRead: 0,
    rowReadCounts: new Map(),
    embedCalls: 0,
    vectorCalls: 0,
    rerankCalls: 0
  };

  const recordRowReads = rows => {
    stats.totalD1RowsRead += rows.length;
    for (const r of rows) {
      stats.rowReadCounts.set(r.id, (stats.rowReadCounts.get(r.id) || 0) + 1);
    }
  };

  const DB = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async all() {
              if (/JOIN\s+files_fts/i.test(sql)) {
                stats.ftsQueries.push({ sql, params });
                if (ftsError) throw ftsError;
                const ids = ftsHandler ? await ftsHandler(params[0], params[1]) : [];
                const rows = ids
                  .map(id => FILE_BY_ID.get(id))
                  .filter(Boolean)
                  .map(row => projectRow(row, sql));
                recordRowReads(rows);
                return { results: rows };
              }
              if (/FROM\s+files\s+WHERE\s+id\s+IN/i.test(sql)) {
                stats.hydrationQueries.push({ sql, params });
                const rows = params
                  .map(id => FILE_BY_ID.get(Number(id)))
                  .filter(Boolean)
                  .map(row => projectRow(row, sql));
                recordRowReads(rows);
                return { results: rows };
              }
              throw new Error(`Unexpected SQL in test: ${sql}`);
            }
          };
        }
      };
    }
  };

  const VECTORIZE = {
    async query(vector, opts) {
      stats.vectorCalls += 1;
      if (vectorError) throw vectorError;
      return { matches: vectorMatches.slice(0, opts.topK) };
    }
  };

  const env = {
    AI: {
      async run(model, input) {
        if (model.includes('embedding')) {
          stats.embedCalls += 1;
          if (embedHandler) return await embedHandler(model, input);
          return { data: [[1, 0, 0, 0]] };
        }
        if (model.includes('reranker')) {
          stats.rerankCalls += 1;
          if (rerankHandler) return await rerankHandler(model, input);
          return {
            response: input.contexts.map((ctx, id) => ({
              id,
              score: Math.max(0.1, 0.95 - id * 0.15)
            }))
          };
        }
        throw new Error(`Unexpected model: ${model}`);
      }
    }
  };

  return { DB, VECTORIZE, env, stats };
}

// Reference copy of the previous sequential hybridSearch implementation for equivalence verification
async function legacySequentialHybridSearch(DB, VECTORIZE, env, query, options = {}) {
  const {
    topK = 50,
    vectorTopK = 30,
    ftsLimit = 30,
    minVectorScore = 0.2,
  } = options;
  let vectorResults = null;
  try {
    const embeddings = await generateEmbeddings(env, [query.trim()], { isQuery: true });
    if (embeddings?.[0] && VECTORIZE) {
      vectorResults = await VECTORIZE.query(embeddings[0], {
        topK: vectorTopK,
        returnMetadata: 'all'
      });
    }
  } catch {
    // ignore
  }
  const candidateIds = new Set();
  const vectorScoreMap = {};
  const ftsHitSet = new Set();
  if (vectorResults?.matches) {
    for (const m of vectorResults.matches) {
      if (m.score >= minVectorScore) {
        candidateIds.add(parseInt(m.id));
        vectorScoreMap[m.id] = m.score;
      }
    }
  }
  let ftsResults = [];
  const runFts = async matchQuery => {
    const ftsResult = await DB.prepare(
      `SELECT f.id, f.name, f.key, f.parent_path, f.is_directory, f.description, f.contentType, f.size, f.downloads, f.likes
       FROM files f
       JOIN files_fts ON f.id = files_fts.rowid
       WHERE files_fts MATCH ?
       ORDER BY rank
       LIMIT ?`
    ).bind(matchQuery, ftsLimit).all();
    return ftsResult.results || [];
  };
  const ftsTokenizedQuery = buildFtsMatchQuery(query);
  if (ftsTokenizedQuery) {
    try {
      ftsResults = await runFts(ftsTokenizedQuery);
      if (ftsResults.length === 0) {
        const orQuery = buildFtsMatchQuery(query, 'OR');
        if (orQuery && orQuery !== ftsTokenizedQuery) {
          ftsResults = await runFts(orQuery);
        }
      }
    } catch {
      // ignore
    }
  }
  for (const row of ftsResults) {
    candidateIds.add(row.id);
    ftsHitSet.add(row.id);
    if (!vectorScoreMap[row.id]) {
      vectorScoreMap[row.id] = 0;
    }
  }
  if (candidateIds.size === 0) {
    return { results: [], keywords: query };
  }
  const idArray = [...candidateIds];
  const placeholders = idArray.map(() => '?').join(',');
  const dbResults = await DB.prepare(
    `SELECT id, name, key, parent_path, is_directory, is_link, link_url, description, contentType, size, downloads, likes, uploaded, uploader_id FROM files WHERE id IN (${placeholders})`
  ).bind(...idArray).all();
  let results = (dbResults.results || []).map(file => ({
    ...file,
    vector_score: vectorScoreMap[file.id] || 0,
    fts_hit: ftsHitSet.has(file.id)
  }));
  const queryTerms = query.toLowerCase().split(/\s+/).filter(t => t.length > 0);
  results = results.map(f => {
    let nameMatchBonus = 0;
    if (f.name) {
      const nameLower = f.name.toLowerCase();
      let matchCount = 0;
      for (const term of queryTerms) {
        if (nameLower.includes(term)) matchCount++;
      }
      nameMatchBonus = matchCount / queryTerms.length;
    }
    return { ...f, name_match: nameMatchBonus };
  });
  results.sort((a, b) => {
    const scoreA = a.vector_score + (a.fts_hit ? 0.5 : 0) + a.name_match * 0.3;
    const scoreB = b.vector_score + (b.fts_hit ? 0.5 : 0) + b.name_match * 0.3;
    return scoreB - scoreA;
  });
  const RERANK_MAX_DOCS = Math.min(Math.max(topK, 20), 50);
  const rerankCandidates = results.slice(0, RERANK_MAX_DOCS);
  const rerankDocs = rerankCandidates.map(f => {
    const parts = [];
    if (f.name) parts.push(f.name);
    if (f.parent_path) parts.push(f.parent_path.replace(/^\/|\/$/g, ''));
    if (f.description && f.description.trim()) parts.push(f.description.trim());
    return parts.join(' | ');
  });
  const rerankResult = await rerankResults(env, query, rerankDocs, RERANK_MAX_DOCS);
  const rerankScoreMap = {};
  if (rerankResult) {
    rerankResult.forEach(r => {
      const originalIndex = r.index;
      if (originalIndex >= 0 && originalIndex < rerankCandidates.length) {
        const fileId = rerankCandidates[originalIndex].id;
        rerankScoreMap[fileId] = r.relevance_score;
      }
    });
  }
  results = results.map(f => ({ ...f, rerank_score: rerankScoreMap[f.id] ?? 0 }));
  const maxRerank = Math.max(...Object.values(rerankScoreMap), 0.001);
  const maxVector = Math.max(...results.map(f => f.vector_score), 0.001);
  results = results.map(f => {
    const rn = f.rerank_score > 0 ? f.rerank_score / maxRerank : 0;
    const vs = f.vector_score > 0 ? f.vector_score / maxVector : 0;
    const ft = f.fts_hit ? 1 : 0;
    const nm = f.name_match || 0;
    let combined;
    if (f.rerank_score > 0) {
      combined = 0.55 * rn + 0.15 * vs + 0.15 * ft + 0.15 * nm;
    } else {
      combined = 0.35 * vs + 0.35 * ft + 0.30 * nm;
    }
    const rerank = Number(f.rerank_score) || 0;
    const vector = Number(f.vector_score) || 0;
    return {
      ...f,
      similarity_score: combined,
      relevance: rerank > 0 ? rerank : vector
    };
  });
  results.sort((a, b) => b.similarity_score - a.similarity_score);
  return { results: results.slice(0, topK), keywords: query };
}

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, message: error.stack || error.message });
  }
}

await test('starts generateEmbeddings and D1 FTS concurrently before awaiting either', async () => {
  const events = [];
  const embedGate = deferred();
  const ftsGate = deferred();

  const { DB, VECTORIZE, env } = createMockEnv({
    embedHandler: async () => {
      events.push('embed:start');
      await embedGate.promise;
      events.push('embed:end');
      return { data: [[1, 0, 0, 0]] };
    },
    ftsHandler: async () => {
      events.push('fts:start');
      await ftsGate.promise;
      events.push('fts:end');
      return [1, 2];
    },
    vectorMatches: [{ id: '2', score: 0.85 }]
  });

  const searchPromise = hybridSearch(DB, VECTORIZE, env, '高等数学A');
  await new Promise(resolve => setImmediate(resolve));

  assert.ok(events.includes('embed:start'), 'expected embedding to have started');
  assert.ok(events.includes('fts:start'), 'expected FTS query to have started before embedding finished');
  assert.ok(!events.includes('embed:end'), 'embedding should still be pending');
  assert.ok(!events.includes('fts:end'), 'FTS should still be pending');

  ftsGate.resolve();
  embedGate.resolve();
  const res = await searchPromise;
  assert.equal(res.results.length, 2);
});

await test('skips hydration query when Vectorize returns zero matches', async () => {
  const { DB, VECTORIZE, env, stats } = createMockEnv({
    ftsHandler: async () => [1, 2],
    vectorMatches: []
  });

  const res = await hybridSearch(DB, VECTORIZE, env, '高等数学A');
  assert.equal(stats.ftsQueries.length, 1);
  assert.equal(stats.hydrationQueries.length, 0, 'expected zero hydration queries');
  assert.equal(stats.totalD1RowsRead, 2);
  assert.equal(res.results.length, 2);
  for (const row of res.results) {
    for (const col of EXPECTED_COLUMNS) {
      assert.ok(col in row, `missing column ${col} in FTS-reused row`);
    }
    assert.equal(row.fts_hit, true);
    assert.equal(row.vector_score, 0);
  }
});

await test('skips hydration query when Vectorize throws an error', async () => {
  const { DB, VECTORIZE, env, stats } = createMockEnv({
    ftsHandler: async () => [1, 3],
    vectorError: new Error('Vectorize unavailable')
  });

  const res = await hybridSearch(DB, VECTORIZE, env, '高等数学A');
  assert.equal(stats.hydrationQueries.length, 0, 'expected zero hydration queries on vector failure');
  assert.deepEqual(res.results.map(r => r.id).sort((a, b) => a - b), [1, 3]);
  assert.ok(res.results.every(r => r.fts_hit === true && r.vector_score === 0));
});

await test('skips hydration query on FTS OR fallback when Vectorize has no qualifying matches', async () => {
  const { DB, VECTORIZE, env, stats } = createMockEnv({
    ftsHandler: async matchQuery => (matchQuery.includes('OR') ? [2, 4] : []),
    vectorMatches: [{ id: '5', score: 0.12 }] // below default minVectorScore=0.2
  });

  const res = await hybridSearch(DB, VECTORIZE, env, '高等数学 复习');
  assert.equal(stats.ftsQueries.length, 2, 'expected AND query followed by OR fallback');
  assert.equal(stats.hydrationQueries.length, 0, 'expected zero hydration queries');
  assert.deepEqual(res.results.map(r => r.id).sort((a, b) => a - b), [2, 4]);
});

await test('hydrates only non-overlapping vector IDs and reads overlapping rows once', async () => {
  const { DB, VECTORIZE, env, stats } = createMockEnv({
    ftsHandler: async () => [1, 2, 3],
    vectorMatches: [
      { id: '2', score: 0.91 },
      { id: '3', score: 0.65 },
      { id: '4', score: 0.82 },
      { id: '4', score: 0.82 }, // duplicate vector ID should be deduplicated
      { id: '5', score: 0.15 }  // below minVectorScore=0.2
    ]
  });

  const res = await hybridSearch(DB, VECTORIZE, env, '高等数学A');
  assert.equal(stats.ftsQueries.length, 1);
  assert.equal(stats.hydrationQueries.length, 1);
  assert.deepEqual(stats.hydrationQueries[0].params, [4], 'expected delta-only hydration for ID 4');
  assert.equal(stats.totalD1RowsRead, 4, 'expected 3 FTS rows + 1 hydrated row = 4 total reads');
  for (const id of [1, 2, 3, 4]) {
    assert.equal(stats.rowReadCounts.get(id), 1, `expected row ${id} to be read exactly once`);
  }

  const byId = new Map(res.results.map(r => [r.id, r]));
  assert.equal(byId.size, 4);
  assert.equal(byId.get(1).fts_hit, true);
  assert.equal(byId.get(1).vector_score, 0);
  assert.equal(byId.get(2).fts_hit, true);
  assert.equal(byId.get(2).vector_score, 0.91);
  assert.equal(byId.get(3).fts_hit, true);
  assert.equal(byId.get(3).vector_score, 0.65);
  assert.equal(byId.get(4).fts_hit, false);
  assert.equal(byId.get(4).vector_score, 0.82);
  assert.equal(byId.get(4).is_link, 1);
  assert.equal(byId.get(4).link_url, 'https://example.com/calculus');
});

await test('skips hydration when all qualifying vector IDs already overlap FTS rows', async () => {
  const { DB, VECTORIZE, env, stats } = createMockEnv({
    ftsHandler: async () => [1, 2],
    vectorMatches: [
      { id: '1', score: 0.77 },
      { id: '2', score: 0.88 }
    ]
  });

  const res = await hybridSearch(DB, VECTORIZE, env, '高等数学A');
  assert.equal(stats.hydrationQueries.length, 0);
  const byId = new Map(res.results.map(r => [r.id, r]));
  assert.equal(byId.get(1).vector_score, 0.77);
  assert.equal(byId.get(2).vector_score, 0.88);
  assert.equal(byId.get(1).fts_hit, true);
  assert.equal(byId.get(2).fts_hit, true);
});

await test('still returns hydrated vector results when FTS fails', async () => {
  const { DB, VECTORIZE, env, stats } = createMockEnv({
    ftsError: new Error('FTS5 syntax error'),
    vectorMatches: [
      { id: '4', score: 0.88 },
      { id: '5', score: 0.41 }
    ]
  });

  const res = await hybridSearch(DB, VECTORIZE, env, '高等数学A');
  assert.equal(stats.hydrationQueries.length, 1);
  assert.deepEqual(stats.hydrationQueries[0].params, [4, 5]);
  assert.deepEqual(res.results.map(r => r.id).sort((a, b) => a - b), [4, 5]);
  assert.ok(res.results.every(r => r.fts_hit === false));
});

await test('produces identical output to the previous sequential implementation across scenarios', async () => {
  const scenarios = [
    {
      name: 'hybrid overlap with reranker',
      query: '高等数学A 期末',
      options: { topK: 3, vectorTopK: 10, ftsLimit: 10, minVectorScore: 0.2 },
      config: {
        ftsHandler: async () => [1, 2, 3],
        vectorMatches: [
          { id: '2', score: 0.92 },
          { id: '4', score: 0.81 },
          { id: '1', score: 0.64 },
          { id: '5', score: 0.1 }
        ]
      }
    },
    {
      name: 'FTS-only fallback without reranker',
      query: '高等数学A 提纲',
      options: { topK: 5 },
      config: {
        ftsHandler: async () => [1, 2],
        vectorError: new Error('timeout'),
        rerankHandler: async () => ({ response: null })
      }
    },
    {
      name: 'FTS OR fallback + vector hit',
      query: '高等数学 微积分',
      options: { topK: 4, minVectorScore: 0.3 },
      config: {
        ftsHandler: async matchQuery => (matchQuery.includes('OR') ? [2, 3] : []),
        vectorMatches: [
          { id: '4', score: 0.89 },
          { id: '2', score: 0.55 }
        ]
      }
    },
    {
      name: 'vector-only when FTS throws',
      query: '线性代数 真题',
      options: { topK: 5 },
      config: {
        ftsError: new Error('db busy'),
        vectorMatches: [
          { id: '5', score: 0.93 },
          { id: '1', score: 0.44 }
        ]
      }
    },
    {
      name: 'empty results',
      query: '不存在的课程',
      options: { topK: 5 },
      config: {
        ftsHandler: async () => [],
        vectorMatches: []
      }
    }
  ];

  for (const scenario of scenarios) {
    const newEnv = createMockEnv(scenario.config);
    const oldEnv = createMockEnv(scenario.config);

    const actual = await hybridSearch(newEnv.DB, newEnv.VECTORIZE, newEnv.env, scenario.query, scenario.options);
    const expected = await legacySequentialHybridSearch(oldEnv.DB, oldEnv.VECTORIZE, oldEnv.env, scenario.query, scenario.options);

    assert.deepEqual(actual, expected, `mismatch in scenario: ${scenario.name}`);
  }
});

if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} 项失败 / ${passed + failures.length} 项`);
  for (const item of failures) {
    console.error(`  - ${item.name}\n    ${item.message}`);
  }
  process.exit(1);
}
console.log(`✓ hybridSearch 并行化与行复用测试全部通过（${passed} 项）`);
