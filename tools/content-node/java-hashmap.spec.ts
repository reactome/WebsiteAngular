// @vitest-environment node
//
// JavaHashMap against the JDK's own HashSet: the orders below were printed by
// OpenJDK 11 for the same keys (a scratch program, not kept: a class whose
// hashCode is Objects.hash(id), as reaction-exporter's glyphs are, added one
// by one or copied with new HashSet<>(list); and GO ids as strings).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { JavaConcurrentHashMap, JavaHashMap } from '../java-compat/java-hashmap.ts';

/** A set of glyph ids, hashed as Objects.hash(id). */
const glyphSet = (options: { capacity?: number } = {}) =>
  new JavaHashMap<number, true>({ hash: JavaHashMap.longObjectsHash, ...options });

const JDK_ADDED: [start: number, count: number, order: number[]][] = [
  [1, 5, [1, 4, 7, 10, 13]],
  [1, 13, [1, 34, 4, 37, 7, 10, 13, 16, 19, 22, 25, 28, 31]],
  [
    1,
    30,
    [
      34, 37, 40, 43, 46, 49, 52, 55, 58, 61, 64, 1, 67, 4, 70, 7, 73, 10, 76, 13, 79, 16, 82, 19,
      85, 22, 88, 25, 28, 31,
    ],
  ],
  [7, 5, [19, 7, 10, 13, 16]],
  [7, 13, [34, 37, 7, 40, 10, 43, 13, 16, 19, 22, 25, 28, 31]],
  [
    7,
    30,
    [
      34, 37, 40, 43, 46, 49, 52, 55, 58, 61, 64, 67, 70, 7, 73, 10, 76, 13, 79, 16, 82, 19, 85, 22,
      88, 25, 91, 28, 94, 31,
    ],
  ],
  [159853, 5, [159859, 159862, 159865, 159856, 159853]],
  [
    159853,
    13,
    [
      159874, 159880, 159877, 159883, 159856, 159853, 159886, 159859, 159889, 159862, 159868,
      159865, 159871,
    ],
  ],
  [
    159853,
    30,
    [
      159907, 159910, 159916, 159913, 159919, 159856, 159853, 159859, 159922, 159928, 159925,
      159862, 159931, 159868, 159865, 159871, 159934, 159940, 159937, 159874, 159880, 159877,
      159883, 159886, 159892, 159889, 159895, 159898, 159904, 159901,
    ],
  ],
  [4000000000, 5, [4000000012, 4000000009, 4000000000, 4000000003, 4000000006]],
  [
    4000000000,
    13,
    [
      4000000012, 4000000009, 4000000015, 4000000036, 4000000003, 4000000033, 4000000006,
      4000000027, 4000000000, 4000000030, 4000000018, 4000000024, 4000000021,
    ],
  ],
  [
    4000000000,
    30,
    [
      4000000012, 4000000075, 4000000009, 4000000015, 4000000078, 4000000003, 4000000066,
      4000000072, 4000000006, 4000000069, 4000000027, 4000000030, 4000000084, 4000000018,
      4000000081, 4000000024, 4000000087, 4000000021, 4000000042, 4000000048, 4000000045,
      4000000036, 4000000033, 4000000039, 4000000060, 4000000057, 4000000000, 4000000063,
      4000000051, 4000000054,
    ],
  ],
];

// Ids 1, 8, 15 ... -- ones whose order depends on the table's size: filled
// one by one, a set of 12 or 24 would iterate differently.
const JDK_COPIED: [count: number, order: number[]][] = [
  [11, [1, 50, 36, 22, 71, 8, 57, 43, 29, 15, 64]],
  [12, [1, 36, 71, 8, 43, 78, 15, 50, 22, 57, 29, 64]],
  [
    23,
    [
      1, 99, 36, 134, 71, 8, 106, 43, 141, 78, 15, 113, 50, 148, 85, 22, 120, 57, 155, 92, 29, 127,
      64,
    ],
  ],
  [
    24,
    [
      162, 99, 36, 106, 43, 113, 50, 120, 57, 127, 64, 1, 134, 71, 8, 141, 78, 15, 148, 85, 22, 155,
      92, 29,
    ],
  ],
  [
    25,
    [
      162, 99, 36, 169, 106, 43, 113, 50, 120, 57, 127, 64, 1, 134, 71, 8, 141, 78, 15, 148, 85, 22,
      155, 92, 29,
    ],
  ],
];

const GO_IDS = [
  'GO:0005576',
  'GO:0005575',
  'GO:0005829',
  'GO:0005886',
  'GO:0005634',
  'GO:0005783',
  'GO:0005788',
  'GO:0005739',
  'GO:0005743',
  'GO:0031410',
  'GO:0005654',
  'GO:0005737',
  'GO:0016020',
  'GO:0005794',
];
const JDK_GO_ORDER = [
  'GO:0005783',
  'GO:0005794',
  'GO:0005576',
  'GO:0005575',
  'GO:0005886',
  'GO:0005743',
  'GO:0005654',
  'GO:0005634',
  'GO:0005788',
  'GO:0005737',
  'GO:0005739',
  'GO:0016020',
  'GO:0005829',
  'GO:0031410',
];

describe('JavaHashMap, as a HashSet of glyphs', () => {
  it("iterates glyphs added one by one in the JDK's order, wherever their ids start", () => {
    for (const [start, count, order] of JDK_ADDED) {
      const set = glyphSet();
      for (let at = 0; at < count; at += 1) set.set(start + at * 3, true);
      expect([...set.keys()], `from ${start}, ${count}`).toEqual(order);
    }
  });

  it('starts a set copied from a collection at the size Java gives it', () => {
    for (const [count, order] of JDK_COPIED) {
      const set = glyphSet({ capacity: JavaHashMap.capacityFor(count) });
      for (let at = 0; at < count; at += 1) set.set(1 + at * 7, true);
      expect([...set.keys()], `${count} copied`).toEqual(order);
    }
  });

  it('sizes a copy as HashSet(Collection) does: 16 buckets to 11, 32 from 12, 64 from 24', () => {
    expect([11, 12, 23, 24].map((size) => JavaHashMap.capacityFor(size))).toEqual([16, 17, 31, 33]);
  });
});

describe('JavaHashMap, as a HashSet of GO ids', () => {
  it("iterates in the JDK's order", () => {
    const set = new JavaHashMap<string, true>();
    for (const id of GO_IDS) set.set(id, true);
    expect([...set.keys()]).toEqual(JDK_GO_ORDER);
  });

  it('finds, and does not find, by key', () => {
    const map = new JavaHashMap<string, number>();
    GO_IDS.forEach((id, at) => map.set(id, at));
    expect(map.get('GO:0005829')).toBe(2);
    expect(map.has('GO:0005829')).toBe(true);
    expect(map.get('GO:9999999')).toBeUndefined();
    expect(map.has('GO:9999999')).toBe(false);
    expect([...map.values()]).toEqual(JDK_GO_ORDER.map((id) => GO_IDS.indexOf(id)));
  });
});

describe('JavaHashMap.computeIfAbsent, in the order JDK 11 gives', () => {
  // Printed by OpenJDK 11 for the same keys (a scratch program): a new key
  // goes to the head of its bucket, and the table grows before an insert.
  const SHORT = ['0005789', '0005635', '0005829'];
  const LONG = [
    '0005886',
    '0005743',
    '0005765',
    '0005829',
    '0005783',
    '0005634',
    '0005788',
    '0005777',
    '0005739',
    '0005794',
    '0005576',
    '0005654',
    '0005737',
    '0016020',
    '0031410',
    '0005789',
    '0005635',
  ];
  const keys = (map: JavaHashMap<string, number>) => [...map.keys()].join(',');

  it('puts a new key at the head of its bucket, where put puts it at the tail', () => {
    const viaCompute = new JavaHashMap<string, number>();
    const viaPut = new JavaHashMap<string, number>();
    for (const key of SHORT) {
      viaCompute.computeIfAbsent(key, () => 1);
      viaPut.set(key, 1);
    }
    expect(keys(viaCompute)).toBe('0005635,0005789,0005829');
    expect(keys(viaPut)).toBe('0005789,0005635,0005829');
  });

  it('grows the table before an insert, not after, across a resize', () => {
    const viaCompute = new JavaHashMap<string, number>();
    for (const key of LONG) viaCompute.computeIfAbsent(key, () => 1);
    expect(keys(viaCompute)).toBe(
      '0005765,0005743,0005886,0005654,0005635,0005789,0005777,0005788,0005634,0005737,0005739,0005829,0031410,0016020,0005794,0005783,0005576'
    );
  });

  it('does not grow on the 13th key, as put does: the check comes before the insert', () => {
    // Keys whose order differs at 16 buckets and at 32.
    const thirteen = [
      '0073116',
      '0071240',
      '0068200',
      '0068712',
      '0012200',
      '0059656',
      '0087176',
      '0053896',
      '0020712',
      '0047496',
      '0090216',
      '0030920',
      '0041128',
    ];
    const viaCompute = new JavaHashMap<string, number>();
    for (const key of thirteen) viaCompute.computeIfAbsent(key, () => 1);
    expect(keys(viaCompute)).toBe(
      '0020712,0068712,0053896,0030920,0087176,0047496,0071240,0068200,0073116,0059656,0012200,0041128,0090216'
    );
  });

  it('keeps what is there, makes only what is not, after puts', () => {
    const map = new JavaHashMap<string, number>();
    for (const key of ['0005789', '0005886', '0005743']) map.set(key, 1);
    let made = 0;
    for (const key of [
      '0005635',
      '0005789',
      '0005765',
      '0005829',
      '0005783',
      '0005634',
      '0005788',
      '0005777',
      '0005739',
      '0005794',
      '0005576',
      '0005654',
    ])
      map.computeIfAbsent(key, () => (made += 1) && 2);
    expect(made).toBe(11);
    expect(map.get('0005789')).toBe(1);
    expect(keys(map)).toBe(
      '0005765,0005886,0005743,0005654,0005635,0005789,0005777,0005788,0005634,0005739,0005829,0005794,0005783,0005576'
    );
  });
  it('finds or adds a key in a tree bin as JDK 11 does, across a resize', () => {
    // Sixteen and thirty-two keys of one String hash ({Aa,BB}^4, ^5, last
    // first), another key after every third, one of them asked for again,
    // then a put. Printed by OpenJDK 11.0.33 for the same steps (the periodic
    // review of 30 Dec 2026). java-compat refused a tree bin until #1550, on
    // v100; main's copy still does until spec 040 T030a carries the fix.
    const java: Record<number, [size: number, order: string]> = {
      4: [
        23,
        'BBAaBBAa,AaBBBBBB,AaBBBBAa,AaBBAaBB,AaBBAaAa,AaAaBBBB,AaAaBBAa,AaAaAaBB,AaAaAaAa,BBAaAaAa,' +
          'BBAaAaBB,BBAaBBBB,BBBBAaAa,BBBBAaBB,BBBBBBAa,BBBBBBBB,k10,k13,k16,after,k1,k4,k7',
      ],
      5: [
        44,
        'k31,k10,k13,k16,k19,after,BBAaBBAaBB,BBBBAaAaBB,BBAaBBBBAa,BBAaBBAaAa,BBAaAaBBBB,' +
          'BBAaAaBBAa,BBAaAaAaBB,BBAaAaAaAa,AaBBBBBBBB,AaBBBBBBAa,AaBBBBAaBB,AaBBBBAaAa,AaBBAaBBBB,' +
          'AaBBAaBBAa,AaBBAaAaBB,AaBBAaAaAa,AaAaBBBBBB,AaAaBBBBAa,AaAaBBAaBB,AaAaBBAaAa,AaAaAaBBBB,' +
          'AaAaAaBBAa,AaAaAaAaBB,AaAaAaAaAa,BBAaBBBBBB,BBBBAaAaAa,BBBBAaBBAa,BBBBAaBBBB,BBBBBBAaAa,' +
          'BBBBBBAaBB,BBBBBBBBAa,BBBBBBBBBB,k1,k4,k22,k7,k25,k28',
      ],
    };
    for (const n of [4, 5]) {
      let colliding = [''];
      for (let i = 0; i < n; i += 1) colliding = colliding.flatMap((s) => [`${s}Aa`, `${s}BB`]);
      colliding.reverse();
      const map = new JavaHashMap<string, number>();
      let made = 0;
      colliding.forEach((key, i) => {
        map.computeIfAbsent(key, () => (made += 1) && 0);
        if (i % 3 === 0) map.computeIfAbsent(`k${i + 1}`, () => 1);
      });
      map.computeIfAbsent(colliding[2] as string, () => (made += 1) && 2);
      map.set('after', 3);
      const [size, order] = java[n] as [number, string];
      expect([n, map.size, made, keys(map)]).toEqual([n, size, colliding.length, order]);
    }
  });
  it('does not grow after an insert into a tree bin that passes three quarters, as put would', () => {
    // 31 keys of one hash, others to 48 of 64 buckets, then the 32nd: JDK 11
    // grows only at the next insert, so the order is still 64 buckets'.
    let colliding = [''];
    for (let i = 0; i < 5; i += 1) colliding = colliding.flatMap((s) => [`${s}Aa`, `${s}BB`]);
    const map = new JavaHashMap<string, number>();
    for (const key of colliding.slice(0, 31)) map.computeIfAbsent(key, () => 0);
    for (let i = 1; map.size < 48; i += 1) map.computeIfAbsent(`k${i}`, () => 1);
    map.computeIfAbsent(colliding[31] as string, () => 0);
    expect([map.size, keys(map)]).toEqual([
      49,
      'k11,k10,k13,k12,k15,k14,k17,k16,AaBBAaBBAa,AaAaBBBBAa,AaBBAaAaBB,AaBBAaBBBB,AaBBBBAaAa,' +
        'AaBBBBAaBB,AaBBBBBBAa,AaBBBBBBBB,BBAaAaAaAa,BBAaAaAaBB,BBAaAaBBAa,BBAaAaBBBB,BBAaBBAaAa,' +
        'BBAaBBAaBB,BBAaBBBBAa,BBAaBBBBBB,BBBBAaAaAa,BBBBAaAaBB,BBBBAaBBAa,BBBBAaBBBB,BBBBBBAaAa,' +
        'BBBBBBAaBB,BBBBBBBBAa,BBBBBBBBBB,AaBBAaAaAa,AaAaBBBBBB,AaAaBBAaBB,AaAaBBAaAa,AaAaAaBBBB,' +
        'AaAaAaBBAa,AaAaAaAaBB,AaAaAaAaAa,k1,k2,k3,k4,k5,k6,k7,k8,k9',
    ]);
  });
});

/** Sets of keys as they were put, and JDK 11's ConcurrentHashMap order of them. */
const CONCURRENT = readFileSync(
  new URL('fixtures/java-concurrent-hashmap.txt', import.meta.url),
  'utf8'
)
  .split('\n')
  .filter((line) => line !== '' && !line.startsWith('#'))
  .map((line) => {
    const [put = '', java = ''] = line.split(' ');
    return { put: put.split(','), java };
  });

describe('JavaConcurrentHashMap, in the order JDK 11 gives', () => {
  const order = (put: string[]) => {
    const map = new JavaConcurrentHashMap<number>();
    for (const key of put) map.set(key, 1);
    return map.keys().join(',');
  };

  it("iterates every set of the fixture in JDK 11's order", () => {
    const wrong = CONCURRENT.filter(({ put, java }) => order(put) !== java).map(
      ({ put }) => put.length
    );
    expect(wrong).toEqual([]);
  });

  it("is not HashMap's order: the fixture holds sets where the two differ", () => {
    const hashMapOrder = (put: string[]) => {
      const map = new JavaHashMap<string, number>();
      for (const key of put) map.set(key, 1);
      return [...map.keys()].join(',');
    };
    expect(CONCURRENT.filter(({ put, java }) => hashMapOrder(put) !== java).length).toBeGreaterThan(
      50
    );
    expect(CONCURRENT.length).toBe(150);
  });

  it('keeps a key where it was when it is put again, with the new value', () => {
    const map = new JavaConcurrentHashMap<number>();
    for (const key of ['Q14204', 'P04637', 'Q13409']) map.set(key, 1);
    const before = map.keys();
    map.set('P04637', 2);
    expect(map.keys()).toEqual(before);
    expect(map.get('P04637')).toBe(2);
    expect(map.size).toBe(3);
  });
});
